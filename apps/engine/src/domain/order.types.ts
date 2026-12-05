import type {
	FeeVaultSnapshot,
	InsuranceFundSnapshot,
	MarketFeedConfig,
} from 'commons';

export type UserVolumeEntry = {
	timestamp: number;
	notional: string;
};

export type UserVolumeState = {
	latestTimestampMs: number;
	entries: UserVolumeEntry[];
};

export type FeeVaultState = Omit<
	FeeVaultSnapshot,
	'fundingFeeRate' | 'liquidationFeeRate'
>;

export type InsuranceFundState = Omit<
	InsuranceFundSnapshot,
	'vaultPositionCount'
>;

export type OpenOrder = {
	userId: string;
	originalOrderId: string;
	qty: string;
	filledQty: string;
	initialMargin?: string;
	remainingMargin?: string;
	initialFeeReserve?: string;
	remainingFeeReserve?: string;
	leverage: string;
};

export type Bid = {
	availableQty: string;
	openOrders: OpenOrder[];
};

export type Ask = Bid;

export interface Orderbook {
	bids: Map<string, Bid>;
	asks: Map<string, Ask>;
	lastTradedPrice: number;
	markPrice: string | null;
	indexPrice: string | null;
	isOracleHealthy: boolean;
	lastIndexUpdatedAt: number | null;
	lastLiveReceiptMs: number | null;
	fundingRate: string;
	fundingPeriodHours: number;
	maxLeverage?: number;
	impactMarginNotional?: string;
	lastFundingPeriodIndex?: number | null;
	lastFundingSettledAt?: number | null;
	nextFundingTimeMs?: number | null;
	premiumIndexSum?: string;
	premiumWeightedSum?: string;
	premiumSampleCount?: number;
	biasSamples: string[];
	feeds?: MarketFeedConfig[];
	marketId: string;
	symbol: string;
}

export type Balance = Map<string, { available: string; locked: string }>;

export type Position = {
	userId: string;
	marketId: string;
	symbol: string;
	side: 'long' | 'short';
	qty: string;
	entryPrice: string;
	margin: string;
	leverage: string;
	realizedPnl: string;
	cumulativeFunding?: string;
};

export type MatchFill = {
	id: string;
	marketId: string;
	symbol: string;
	price: string;
	qty: string;
	makerId: string;
	takerId: string;
	takerSide: 'buy' | 'sell';
	makerOrderId: string;
	takerOrderId: string;
	makerLeverage: string;
	takerLeverage: string;
	makerReservedMargin: string;
	takerReservedMargin: string;
	makerReservedFee: string;
	takerReservedFee: string;
	makerFee: string;
	takerFee: string;
	makerFeeRate?: string;
	takerFeeRate?: string;
	makerTier?: string;
	takerTier?: string;
	makerRealizedPnl: string;
	takerRealizedPnl: string;
	timestamp: number;
};
