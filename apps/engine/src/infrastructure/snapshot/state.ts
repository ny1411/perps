import type { LiquidationRecord } from 'commons';
import type {
	Ask,
	Bid,
	FeeVaultState,
	InsuranceFundState,
	MatchFill,
	Orderbook,
	Position,
	UserVolumeState,
} from '../../domain/order.types';
import {
	balances,
	fillsByMarket,
	insuranceFund,
	liquidationHistory,
	orderbooks,
	positions,
	userVolumes,
} from '../../domain/orderbook';
import { getFeeVaultSnapshot, restoreFeeVaultState } from '../../domain/fees';
import { restoreInsuranceFundState } from '../../domain/risk/insuranceFund';
import {
	DEFAULT_IMPACT_MARGIN_NOTIONAL,
	DEFAULT_MAX_LEVERAGE,
} from '../../domain/pricing/funding';
import { DEFAULT_FUNDING_PERIOD_HOURS } from '../../domain/pricing/markPrice';
import { setLastProcessedId } from '../redis/engineQueue/constants';

type SerializedOrderbook = Omit<Orderbook, 'bids' | 'asks'> & {
	bids: [string, Bid][];
	asks: [string, Ask][];
};

export type EngineSnapshot = {
	version: string;
	timestamp: string;
	lastProcessedId: string;
	orderbooks: SerializedOrderbook[];
	balances: [string, { available: string; locked: string }][];
	positions: [string, Position][];
	fillsByMarket: [string, MatchFill[]][];
	userVolumes?: [string, UserVolumeState][];
	feeVault?: FeeVaultState;
	insuranceFund?: InsuranceFundState;
	liquidationHistory?: LiquidationRecord[];
};

export function captureEngineState(lastProcessedId: string): EngineSnapshot {
	const snapshotVersion = process.env.SNAPSHOT_VERSION;
	if (!snapshotVersion) throw new Error('SNAPSHOT_VERSION is not set');
	const {
		fundingFeeRate: _fundingFeeRate,
		liquidationFeeRate: _liquidationFeeRate,
		...feeVaultData
	} = getFeeVaultSnapshot();

	let snapshot: EngineSnapshot = {
		version: snapshotVersion,
		timestamp: Date.now().toString(),
		lastProcessedId: lastProcessedId,
		orderbooks: orderbooks.map(({ bids, asks, ...remainingBookDetails }) => ({
			...remainingBookDetails,
			bids: [...bids.entries()],
			asks: [...asks.entries()],
		})),
		balances: [...balances.entries()].map(([userId, balance]) => [
			userId,
			{ ...balance },
		]),
		positions: [...positions.entries()].map(([key, position]) => [
			key,
			{ ...position },
		]),
		fillsByMarket: [...fillsByMarket.entries()].map(([marketId, fills]) => [
			marketId,
			fills.map((fill) => ({ ...fill })),
		]),
		userVolumes: [...userVolumes.entries()].map(([userId, state]) => [
			userId,
			{
				latestTimestampMs: state.latestTimestampMs,
				entries: state.entries.map((entry) => ({ ...entry })),
			},
		]),
		feeVault: feeVaultData,
		insuranceFund: { ...insuranceFund },
		liquidationHistory: liquidationHistory.map((entry) => ({
			...entry,
			adlMatches: entry.adlMatches.map((match) => ({ ...match })),
		})),
	};
	// Detach nested orders, fee totals, and history before any asynchronous I/O.
	return JSON.parse(JSON.stringify(snapshot)) as EngineSnapshot;
}

export function restoreEngineState(data: EngineSnapshot, recovering = true) {
	const snapshotData = structuredClone(data);
	const restoredOrderbooks: Orderbook[] = snapshotData.orderbooks.map(
		({ bids, asks, ...oldOrderbook }) => ({
			...oldOrderbook,
			indexPrice: oldOrderbook.indexPrice ?? null,
			isOracleHealthy: oldOrderbook.isOracleHealthy ?? false,
			lastIndexUpdatedAt: oldOrderbook.lastIndexUpdatedAt ?? null,
			lastLiveReceiptMs: recovering ? null : oldOrderbook.lastLiveReceiptMs,
			fundingRate: oldOrderbook.fundingRate ?? '0',
			fundingPeriodHours:
				oldOrderbook.fundingPeriodHours ?? DEFAULT_FUNDING_PERIOD_HOURS,
			maxLeverage: oldOrderbook.maxLeverage ?? DEFAULT_MAX_LEVERAGE,
			impactMarginNotional:
				oldOrderbook.impactMarginNotional ?? DEFAULT_IMPACT_MARGIN_NOTIONAL,
			lastFundingPeriodIndex: oldOrderbook.lastFundingPeriodIndex ?? null,
			lastFundingSettledAt: oldOrderbook.lastFundingSettledAt ?? null,
			nextFundingTimeMs: oldOrderbook.nextFundingTimeMs ?? null,
			premiumIndexSum: oldOrderbook.premiumIndexSum ?? '0',
			premiumWeightedSum: oldOrderbook.premiumWeightedSum ?? '0',
			premiumSampleCount: oldOrderbook.premiumSampleCount ?? 0,
			biasSamples: Array.isArray(oldOrderbook.biasSamples)
				? oldOrderbook.biasSamples
				: [],
			bids: new Map(bids),
			asks: new Map(asks),
		}),
	);
	orderbooks.splice(0, orderbooks.length, ...restoredOrderbooks);

	balances.clear();
	for (const [userId, balance] of snapshotData.balances) {
		balances.set(userId, balance);
	}

	positions.clear();
	for (const [key, position] of snapshotData.positions ?? []) {
		positions.set(key, {
			...position,
			cumulativeFunding: position.cumulativeFunding ?? '0',
		});
	}

	fillsByMarket.clear();
	for (const [marketId, fills] of snapshotData.fillsByMarket ?? []) {
		fillsByMarket.set(
			marketId,
			fills.map((fill) => ({ ...fill })),
		);
	}

	userVolumes.clear();
	for (const [userId, state] of snapshotData.userVolumes ?? []) {
		userVolumes.set(userId, {
			latestTimestampMs: state.latestTimestampMs,
			entries: Array.isArray(state.entries)
				? state.entries.map((entry) => ({ ...entry }))
				: [],
		});
	}

	restoreFeeVaultState(snapshotData.feeVault);
	restoreInsuranceFundState(
		snapshotData.insuranceFund,
		snapshotData.feeVault?.totalBalance,
		snapshotData.feeVault?.totalTradingFees,
		snapshotData.feeVault?.totalLiquidationFees,
	);
	liquidationHistory.splice(
		0,
		liquidationHistory.length,
		...(snapshotData.liquidationHistory ?? []).map((entry) => ({
			...entry,
			adlMatches: Array.isArray(entry.adlMatches)
				? entry.adlMatches.map((match) => ({ ...match }))
				: [],
		})),
	);

	setLastProcessedId(snapshotData.lastProcessedId);
	return restoredOrderbooks;
}
