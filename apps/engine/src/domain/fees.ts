import {
	DEFAULT_FEE_TIERS,
	DEFAULT_FUNDING_FEE_RATE,
	DEFAULT_LIQUIDATION_FEE_RATE,
	VOLUME_WINDOW_MS,
	compareNonNegativeDecimals,
	resolveFeeTierForVolume,
	type FeeScheduleResponse,
	type FeeTierConfig,
	type FeeTierId,
	type FeeVaultSnapshot,
	type MarketFeeTotals,
	type UserFeeProfile,
} from 'commons';
import { Money } from '../utils/money';
import type { FeeVaultState, UserVolumeEntry, UserVolumeState } from './order.types';
import { createEmptyFeeVault, feeVault, userVolumes } from './orderbook';
import {
	creditLiquidationFeeToInsuranceFund,
	creditTradingFeeToInsuranceFund,
	resetInsuranceFundState,
} from './risk/insuranceFund';

const NON_NEGATIVE_DECIMAL_RE = /^\d+(\.\d+)?$/;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const MAX_VOLUME_ENTRIES_BEFORE_COMPACT = 2000;

export type LoadedFeeConfig = {
	tiers: readonly FeeTierConfig[];
	fundingFeeRate: Money;
	liquidationFeeRate: Money;
	baseMakerFeeRate: Money;
	baseTakerFeeRate: Money;
};

export type UserFeeRates = {
	tier: FeeTierConfig;
	volume30d: Money;
	makerFeeRate: Money;
	takerFeeRate: Money;
	maxFeeRate: Money;
	restingOrderReserveFeeRate: Money;
};

let cachedEnvSignature: string | null = null;
let cachedFeeConfig: LoadedFeeConfig | null = null;

function parseNonNegativeRate(
	rawValue: string | undefined,
	fallback: string,
	envName: string,
	maxExclusive?: string,
): Money {
	const trimmed = rawValue?.trim();
	if (!trimmed) {
		return new Money(fallback);
	}
	if (!NON_NEGATIVE_DECIMAL_RE.test(trimmed)) {
		throw new Error(`Invalid ${envName}: expected non-negative decimal string`);
	}
	const parsed = new Money(trimmed);
	if (maxExclusive !== undefined && parsed.gte(maxExclusive)) {
		throw new Error(`Invalid ${envName}: must be < ${maxExclusive}`);
	}
	return parsed;
}

function parseFeeTiersFromEnv(
	rawJson: string | undefined,
	makerOverride?: string,
	takerOverride?: string,
): readonly FeeTierConfig[] {
	if (rawJson?.trim()) {
		const parsed = JSON.parse(rawJson) as unknown;
		if (!Array.isArray(parsed) || parsed.length === 0) {
			throw new Error('Invalid FEE_TIERS_JSON: must be a non-empty array');
		}
		const validated: FeeTierConfig[] = parsed.map((entry, idx) => {
			if (!entry || typeof entry !== 'object') {
				throw new Error(`Invalid FEE_TIERS_JSON[${idx}]: expected object`);
			}
			const item = entry as Partial<FeeTierConfig>;
			if (
				typeof item.id !== 'string' ||
				typeof item.name !== 'string' ||
				typeof item.min30dVolumeUsd !== 'string' ||
				!NON_NEGATIVE_DECIMAL_RE.test(item.min30dVolumeUsd) ||
				typeof item.makerFeeRate !== 'string' ||
				!NON_NEGATIVE_DECIMAL_RE.test(item.makerFeeRate) ||
				typeof item.takerFeeRate !== 'string' ||
				!NON_NEGATIVE_DECIMAL_RE.test(item.takerFeeRate)
			) {
				throw new Error(`Invalid FEE_TIERS_JSON[${idx}]: malformed tier fields`);
			}
			return {
				id: item.id as FeeTierId,
				name: item.name,
				min30dVolumeUsd: item.min30dVolumeUsd,
				makerFeeRate: item.makerFeeRate,
				takerFeeRate: item.takerFeeRate,
			};
		});
		return validated.sort((a, b) =>
			compareNonNegativeDecimals(a.min30dVolumeUsd, b.min30dVolumeUsd),
		);
	}

	const tiers = DEFAULT_FEE_TIERS.map((tier) => ({ ...tier }));
	const firstTier = tiers[0]!;
	if (makerOverride?.trim()) {
		const rate = parseNonNegativeRate(
			makerOverride,
			firstTier.makerFeeRate,
			'MAKER_FEE_RATE',
			'1',
		);
		if (!rate.equals(firstTier.makerFeeRate)) {
			firstTier.makerFeeRate = rate.toFixed();
		}
	}
	if (takerOverride?.trim()) {
		const rate = parseNonNegativeRate(
			takerOverride,
			firstTier.takerFeeRate,
			'TAKER_FEE_RATE',
			'1',
		);
		if (!rate.equals(firstTier.takerFeeRate)) {
			firstTier.takerFeeRate = rate.toFixed();
		}
	}
	return tiers;
}

export function getFeeConfig(): LoadedFeeConfig {
	const rawTiers = process.env.FEE_TIERS_JSON ?? '';
	const rawMaker = process.env.MAKER_FEE_RATE ?? '';
	const rawTaker = process.env.TAKER_FEE_RATE ?? '';
	const rawFunding = process.env.FUNDING_FEE_RATE ?? '';
	const rawLiquidation = process.env.LIQUIDATION_FEE_RATE ?? '';
	const envSignature = [
		rawTiers,
		rawMaker,
		rawTaker,
		rawFunding,
		rawLiquidation,
	].join('|');

	if (cachedFeeConfig && cachedEnvSignature === envSignature) {
		return cachedFeeConfig;
	}

	const tiers = parseFeeTiersFromEnv(
		process.env.FEE_TIERS_JSON,
		process.env.MAKER_FEE_RATE,
		process.env.TAKER_FEE_RATE,
	);
	const baseTier = tiers[0]!;
	const fundingFeeRate = parseNonNegativeRate(
		process.env.FUNDING_FEE_RATE,
		DEFAULT_FUNDING_FEE_RATE,
		'FUNDING_FEE_RATE',
		'1',
	);
	const liquidationFeeRate = parseNonNegativeRate(
		process.env.LIQUIDATION_FEE_RATE,
		DEFAULT_LIQUIDATION_FEE_RATE,
		'LIQUIDATION_FEE_RATE',
		'1',
	);

	cachedFeeConfig = {
		tiers,
		fundingFeeRate,
		liquidationFeeRate,
		baseMakerFeeRate: new Money(baseTier.makerFeeRate),
		baseTakerFeeRate: new Money(baseTier.takerFeeRate),
	};
	cachedEnvSignature = envSignature;
	return cachedFeeConfig;
}

export function getFeeScheduleResponse(): FeeScheduleResponse {
	const config = getFeeConfig();
	return {
		volumeWindowDays: 30,
		fundingFeeRate: config.fundingFeeRate.toFixed(),
		liquidationFeeRate: config.liquidationFeeRate.toFixed(),
		liquidationImplemented: true,
		tiers: config.tiers.map((tier) => ({ ...tier })),
	};
}

function pruneExpiredEntries(state: UserVolumeState, referenceMs: number): void {
	const cutoff = referenceMs - VOLUME_WINDOW_MS;
	if (state.entries.length === 0) return;
	if (state.entries[0]!.timestamp > cutoff) return;
	state.entries = state.entries.filter((entry) => entry.timestamp > cutoff);
}

function compactOldEntries(state: UserVolumeState, referenceMs: number): void {
	if (state.entries.length <= MAX_VOLUME_ENTRIES_BEFORE_COMPACT) return;
	const recentThreshold = referenceMs - ONE_DAY_MS;
	const hourlyBuckets = new Map<number, Money>();
	const recentEntries: UserVolumeEntry[] = [];

	for (const entry of state.entries) {
		if (entry.timestamp >= recentThreshold) {
			recentEntries.push(entry);
			continue;
		}
		const bucketTs = Math.floor(entry.timestamp / ONE_HOUR_MS) * ONE_HOUR_MS;
		const existing = hourlyBuckets.get(bucketTs) ?? new Money(0);
		hourlyBuckets.set(bucketTs, existing.plus(entry.notional));
	}

	const compactedOld: UserVolumeEntry[] = [...hourlyBuckets.entries()]
		.sort(([a], [b]) => a - b)
		.map(([timestamp, notional]) => ({
			timestamp,
			notional: notional.toFixed(),
		}));

	state.entries = [...compactedOld, ...recentEntries];
}

export function recordUserTradeVolume(
	userId: string,
	notional: Money | string,
	timestampMs: number,
): void {
	const amount = notional instanceof Money ? notional : new Money(notional);
	if (!amount.gt(0) || !Number.isFinite(timestampMs)) return;

	let state = userVolumes.get(userId);
	if (!state) {
		state = {
			latestTimestampMs: timestampMs,
			entries: [],
		};
		userVolumes.set(userId, state);
	}

	const refMs = Math.max(state.latestTimestampMs, timestampMs);
	state.latestTimestampMs = refMs;
	pruneExpiredEntries(state, refMs);

	if (timestampMs <= refMs - VOLUME_WINDOW_MS) {
		return;
	}

	const last = state.entries[state.entries.length - 1];
	if (last && last.timestamp === timestampMs) {
		last.notional = new Money(last.notional).plus(amount).toFixed();
	} else {
		state.entries.push({
			timestamp: timestampMs,
			notional: amount.toFixed(),
		});
		if (last && timestampMs < last.timestamp) {
			state.entries.sort((a, b) => a.timestamp - b.timestamp);
		}
	}

	compactOldEntries(state, refMs);
}

export function getUser30dVolume(userId: string, nowMs?: number): Money {
	const state = userVolumes.get(userId);
	if (!state || state.entries.length === 0) {
		return new Money(0);
	}

	if (
		nowMs !== undefined &&
		Number.isFinite(nowMs) &&
		nowMs < state.latestTimestampMs
	) {
		const cutoff = nowMs - VOLUME_WINDOW_MS;
		let total = new Money(0);
		for (const entry of state.entries) {
			if (entry.timestamp > cutoff && entry.timestamp <= nowMs) {
				total = total.plus(entry.notional);
			}
		}
		return total;
	}

	const refMs =
		nowMs !== undefined && Number.isFinite(nowMs)
			? nowMs
			: Math.max(Date.now(), state.latestTimestampMs);

	state.latestTimestampMs = refMs;
	pruneExpiredEntries(state, refMs);

	let total = new Money(0);
	for (const entry of state.entries) {
		total = total.plus(entry.notional);
	}
	return total;
}

export function getUserFeeRates(userId: string, nowMs?: number): UserFeeRates {
	const config = getFeeConfig();
	const volume30d = getUser30dVolume(userId, nowMs);
	const tier = resolveFeeTierForVolume(volume30d.toFixed(), config.tiers);
	const makerFeeRate = new Money(tier.makerFeeRate);
	const takerFeeRate = new Money(tier.takerFeeRate);
	const maxFeeRate = Money.max(makerFeeRate, takerFeeRate);
	// Resting GTC orders reserve at least Tier 1 maker rate so 30d volume expiry cannot cause negative available balance on later fill.
	const restingOrderReserveFeeRate = Money.max(
		maxFeeRate,
		config.baseMakerFeeRate,
	);

	return {
		tier,
		volume30d,
		makerFeeRate,
		takerFeeRate,
		maxFeeRate,
		restingOrderReserveFeeRate,
	};
}

export function getUserFeeProfile(
	userId: string,
	nowMs?: number,
): UserFeeProfile {
	const { tier, volume30d } = getUserFeeRates(userId, nowMs);
	return {
		tierId: tier.id,
		tierName: tier.name,
		volume30d: volume30d.toFixed(),
		makerFeeRate: tier.makerFeeRate,
		takerFeeRate: tier.takerFeeRate,
	};
}

function getOrCreateMarketFeeTotals(marketId: string): MarketFeeTotals {
	let marketTotals = feeVault.byMarket[marketId];
	if (!marketTotals) {
		marketTotals = {
			tradingFees: '0',
			makerFees: '0',
			takerFees: '0',
			fundingFees: '0',
			liquidationFees: '0',
		};
		feeVault.byMarket[marketId] = marketTotals;
	}
	return marketTotals;
}

export function recordCollectedTradingFee(
	marketId: string,
	role: 'maker' | 'taker',
	fee: Money | string,
): void {
	const amount = fee instanceof Money ? fee : new Money(fee);
	if (!amount.gt(0)) return;

	feeVault.totalBalance = new Money(feeVault.totalBalance)
		.plus(amount)
		.toFixed();
	feeVault.totalTradingFees = new Money(feeVault.totalTradingFees)
		.plus(amount)
		.toFixed();

	const marketTotals = getOrCreateMarketFeeTotals(marketId);
	marketTotals.tradingFees = new Money(marketTotals.tradingFees)
		.plus(amount)
		.toFixed();

	if (role === 'maker') {
		feeVault.totalMakerFees = new Money(feeVault.totalMakerFees)
			.plus(amount)
			.toFixed();
		marketTotals.makerFees = new Money(marketTotals.makerFees)
			.plus(amount)
			.toFixed();
	} else {
		feeVault.totalTakerFees = new Money(feeVault.totalTakerFees)
			.plus(amount)
			.toFixed();
		marketTotals.takerFees = new Money(marketTotals.takerFees)
			.plus(amount)
			.toFixed();
	}

	creditTradingFeeToInsuranceFund(amount);
}

export function recordCollectedLiquidationFee(
	marketId: string,
	fee: Money | string,
): void {
	const amount = fee instanceof Money ? fee : new Money(fee);
	if (!amount.gt(0)) return;

	feeVault.totalBalance = new Money(feeVault.totalBalance)
		.plus(amount)
		.toFixed();
	feeVault.totalLiquidationFees = new Money(feeVault.totalLiquidationFees)
		.plus(amount)
		.toFixed();

	const marketTotals = getOrCreateMarketFeeTotals(marketId);
	marketTotals.liquidationFees = new Money(marketTotals.liquidationFees)
		.plus(amount)
		.toFixed();

	creditLiquidationFeeToInsuranceFund(amount);
}

export function getFeeVaultSnapshot(): FeeVaultSnapshot {
	const config = getFeeConfig();
	const byMarket: Record<string, MarketFeeTotals> = {};
	for (const [marketId, totals] of Object.entries(feeVault.byMarket)) {
		byMarket[marketId] = { ...totals };
	}

	return {
		totalBalance: feeVault.totalBalance,
		totalTradingFees: feeVault.totalTradingFees,
		totalMakerFees: feeVault.totalMakerFees,
		totalTakerFees: feeVault.totalTakerFees,
		totalFundingFees: feeVault.totalFundingFees,
		totalLiquidationFees: feeVault.totalLiquidationFees,
		fundingFeeRate: config.fundingFeeRate.toFixed(),
		liquidationFeeRate: config.liquidationFeeRate.toFixed(),
		byMarket,
	};
}

export function restoreFeeVaultState(nextVault?: Partial<FeeVaultState>): void {
	const empty = createEmptyFeeVault();
	const byMarket: Record<string, MarketFeeTotals> = {};
	for (const [marketId, totals] of Object.entries(nextVault?.byMarket ?? {})) {
		byMarket[marketId] = {
			tradingFees: totals?.tradingFees ?? '0',
			makerFees: totals?.makerFees ?? '0',
			takerFees: totals?.takerFees ?? '0',
			fundingFees: totals?.fundingFees ?? '0',
			liquidationFees: totals?.liquidationFees ?? '0',
		};
	}

	Object.assign(feeVault, {
		totalBalance: nextVault?.totalBalance ?? empty.totalBalance,
		totalTradingFees: nextVault?.totalTradingFees ?? empty.totalTradingFees,
		totalMakerFees: nextVault?.totalMakerFees ?? empty.totalMakerFees,
		totalTakerFees: nextVault?.totalTakerFees ?? empty.totalTakerFees,
		totalFundingFees: nextVault?.totalFundingFees ?? empty.totalFundingFees,
		totalLiquidationFees:
			nextVault?.totalLiquidationFees ?? empty.totalLiquidationFees,
		byMarket,
	});
}

export function resetFeeState(): void {
	userVolumes.clear();
	restoreFeeVaultState();
	resetInsuranceFundState();
}
