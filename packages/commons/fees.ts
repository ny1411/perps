export const VOLUME_WINDOW_DAYS = 30;
export const VOLUME_WINDOW_MS = VOLUME_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export const DEFAULT_FUNDING_FEE_RATE = '0';
export const DEFAULT_LIQUIDATION_FEE_RATE = '0.01';
export const DEFAULT_INSURANCE_ADL_THRESHOLD_RATIO = '0.5';

export type InsuranceFundSnapshot = {
	balance: string;
	highWaterMark: string;
	adlThresholdRatio: string;
	totalTradingFeeInflows: string;
	totalLiquidationFees: string;
	totalBankruptcySurpluses: string;
	totalBadDebtPaid: string;
	totalAdlOffset: string;
	adlTriggerCount: number;
	liquidationCount: number;
	vaultPositionCount: number;
};

export type AdlMatchRecord = {
	userId: string;
	side: 'long' | 'short';
	qty: string;
	price: string;
	pnlPercent: string;
	effectiveLeverage: string;
	adlRanking: string;
	realizedPnl: string;
};

export type LiquidationRecord = {
	id: string;
	marketId: string;
	symbol: string;
	userId: string;
	side: 'long' | 'short';
	qty: string;
	entryPrice: string;
	markPrice: string;
	liquidationPrice: string;
	bankruptcyPrice: string;
	bookFilledQty: string;
	backstopQty: string;
	adlQty: string;
	liquidationFee: string;
	bankruptcySurplus: string;
	badDebt: string;
	adlMatches: AdlMatchRecord[];
	reason: 'mark_price' | 'funding_shortfall' | 'margin_exhausted' | 'order_fill';
	timestamp: number;
};

export type FeeTierId =
	| 'tier_1'
	| 'tier_2'
	| 'tier_3'
	| 'tier_4'
	| 'tier_5'
	| 'tier_6'
	| 'vip_1'
	| 'vip_2'
	| 'vip_3'
	| 'vip_4'
	| 'vip_5';

export type FeeTierConfig = {
	id: FeeTierId;
	name: string;
	min30dVolumeUsd: string;
	makerFeeRate: string;
	takerFeeRate: string;
};

export type UserFeeProfile = {
	tierId: FeeTierId;
	tierName: string;
	volume30d: string;
	makerFeeRate: string;
	takerFeeRate: string;
};

export type MarketFeeTotals = {
	tradingFees: string;
	makerFees: string;
	takerFees: string;
	fundingFees: string;
	liquidationFees: string;
};

export type FeeVaultSnapshot = {
	totalBalance: string;
	totalTradingFees: string;
	totalMakerFees: string;
	totalTakerFees: string;
	totalFundingFees: string;
	totalLiquidationFees: string;
	fundingFeeRate: string;
	liquidationFeeRate: string;
	byMarket: Record<string, MarketFeeTotals>;
};

export type FeeScheduleResponse = {
	volumeWindowDays: number;
	fundingFeeRate: string;
	liquidationFeeRate: string;
	liquidationImplemented: boolean;
	tiers: FeeTierConfig[];
};

export const DEFAULT_FEE_TIERS: readonly FeeTierConfig[] = [
	{
		id: 'tier_1',
		name: 'Tier 1',
		min30dVolumeUsd: '0',
		makerFeeRate: '0.00020',
		takerFeeRate: '0.00050',
	},
	{
		id: 'tier_2',
		name: 'Tier 2',
		min30dVolumeUsd: '500000',
		makerFeeRate: '0.00019',
		takerFeeRate: '0.00045',
	},
	{
		id: 'tier_3',
		name: 'Tier 3',
		min30dVolumeUsd: '1000000',
		makerFeeRate: '0.00018',
		takerFeeRate: '0.00040',
	},
	{
		id: 'tier_4',
		name: 'Tier 4',
		min30dVolumeUsd: '5000000',
		makerFeeRate: '0.00016',
		takerFeeRate: '0.00035',
	},
	{
		id: 'tier_5',
		name: 'Tier 5',
		min30dVolumeUsd: '10000000',
		makerFeeRate: '0.00013',
		takerFeeRate: '0.00030',
	},
	{
		id: 'tier_6',
		name: 'Tier 6',
		min30dVolumeUsd: '25000000',
		makerFeeRate: '0.00010',
		takerFeeRate: '0.00028',
	},
	{
		id: 'vip_1',
		name: 'VIP 1',
		min30dVolumeUsd: '50000000',
		makerFeeRate: '0.00010',
		takerFeeRate: '0.00026',
	},
	{
		id: 'vip_2',
		name: 'VIP 2',
		min30dVolumeUsd: '100000000',
		makerFeeRate: '0.00008',
		takerFeeRate: '0.00024',
	},
	{
		id: 'vip_3',
		name: 'VIP 3',
		min30dVolumeUsd: '150000000',
		makerFeeRate: '0.00005',
		takerFeeRate: '0.00022',
	},
	{
		id: 'vip_4',
		name: 'VIP 4',
		min30dVolumeUsd: '200000000',
		makerFeeRate: '0',
		takerFeeRate: '0.00020',
	},
	{
		id: 'vip_5',
		name: 'VIP 5',
		min30dVolumeUsd: '250000000',
		makerFeeRate: '0',
		takerFeeRate: '0.00015',
	},
] as const;

export function compareNonNegativeDecimals(a: string, b: string): number {
	const [intA = '0', fracA = ''] = a.trim().split('.');
	const [intB = '0', fracB = ''] = b.trim().split('.');

	const normIntA = intA.replace(/^0+(?=\d)/, '') || '0';
	const normIntB = intB.replace(/^0+(?=\d)/, '') || '0';

	if (normIntA.length !== normIntB.length) {
		return normIntA.length < normIntB.length ? -1 : 1;
	}
	if (normIntA !== normIntB) {
		return normIntA < normIntB ? -1 : 1;
	}

	const maxFracLen = Math.max(fracA.length, fracB.length);
	const paddedFracA = fracA.padEnd(maxFracLen, '0');
	const paddedFracB = fracB.padEnd(maxFracLen, '0');
	if (paddedFracA === paddedFracB) return 0;
	return paddedFracA < paddedFracB ? -1 : 1;
}

export function resolveFeeTierForVolume(
	volume30dUsd: string,
	tiers: readonly FeeTierConfig[] = DEFAULT_FEE_TIERS,
): FeeTierConfig {
	const normalized = /^\d+(\.\d+)?$/.test(volume30dUsd.trim())
		? volume30dUsd.trim()
		: '0';

	let matched = tiers[0] ?? DEFAULT_FEE_TIERS[0]!;
	for (const tier of tiers) {
		if (compareNonNegativeDecimals(normalized, tier.min30dVolumeUsd) >= 0) {
			matched = tier;
		}
	}
	return matched;
}
