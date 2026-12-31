import type { InsuranceFundSnapshot, LiquidationRecord } from './fees';
import type { MarketFeedConfig } from './exchangeRegistry';

export {
	EXCHANGE_REGISTRY,
	SUPPORTED_EXCHANGES,
	extractSpotSymbolFromFeed,
	isSupportedExchange,
	validateMarketFeeds,
	validateSingleFeed,
	type ExchangeId,
	type ExchangeSpec,
	type MarketFeedConfig,
} from './exchangeRegistry';

export {
	DEFAULT_FEE_TIERS,
	DEFAULT_FUNDING_FEE_RATE,
	DEFAULT_INSURANCE_ADL_THRESHOLD_RATIO,
	DEFAULT_LIQUIDATION_FEE_RATE,
	VOLUME_WINDOW_DAYS,
	VOLUME_WINDOW_MS,
	compareNonNegativeDecimals,
	resolveFeeTierForVolume,
	type AdlMatchRecord,
	type FeeScheduleResponse,
	type FeeTierConfig,
	type FeeTierId,
	type FeeVaultSnapshot,
	type InsuranceFundSnapshot,
	type LiquidationRecord,
	type MarketFeeTotals,
	type UserFeeProfile,
} from './fees';

type LimitOrder = {
	type: 'limit';
	price: string;
	time_in_force?: 'gtc' | 'ioc' | 'fok';
};

type MarketOrder = {
	type: 'market';
	time_in_force?: 'ioc' | 'fok';
};

type CreateOrder = {
	messageType: 'create_order';
	qty: string;
	side: 'buy' | 'sell';
	marketId: string;
	leverage?: string;
	orderId: string;
	userId: string;
} & (LimitOrder | MarketOrder);

export const ENGINE_COMMAND_DEADLINE_MS = 10_000;
export const ENGINE_COMMITS_STREAM = 'engine-commits';

export type EngineCommandMetadata = {
	/** Producer-assigned execution deadline, independent of reply waiting. */
	submittedAt?: string;
	expiresAt?: string;
};

export type ToEngine = EngineCommandMetadata &
	(
		| {
				messageType: 'onramp';
				userId: string;
				amount: string;
				depositAmount?: string;
		  }
		| CreateOrder
		| {
				messageType: 'cancel_order';
				marketId: string;
				orderId: string;
				userId: string;
		  }
		| {
				messageType: 'create_market';
				marketId: string;
				symbol: string;
				feeds: MarketFeedConfig[];
		  }
		| {
				messageType: 'market_update';
				marketId: string;
				indexPrice: string;
				updatedAt: string;
				isOracleHealthy?: boolean;
				activeFeedCount?: number;
				fundingRate?: string;
		  }
		| {
				messageType: 'get_account';
				userId: string;
		  }
		| {
				messageType: 'get_positions';
				userId: string;
				marketId?: string;
		  }
		| {
				messageType: 'get_open_orders';
				userId: string;
				marketId?: string;
		  }
		| {
				messageType: 'get_insurance_fund';
		  }
		| {
				messageType: 'get_liquidations';
				marketId?: string;
				userId?: string;
				limit?: number;
		  }
	);

export type CreateOrderCommand = CreateOrder;

export type EngineOpenOrder = {
	orderId: string;
	marketId: string;
	symbol: string;
	side: 'buy' | 'sell';
	price: string;
	qty: string;
	filledQty: string;
	remainingQty: string;
	leverage: string;
	status: 'Open' | 'PartiallyFilled';
};

export type EnginePosition = {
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
	markPrice: string | null;
	unrealizedPnl: string;
};

export type MatchFill = {
	id: string;
	marketId: string;
	symbol: string;
	makerId: string;
	takerId: string;
	takerSide: 'buy' | 'sell';
	makerFee: string;
	takerFee: string;
	makerFeeRate?: string;
	takerFeeRate?: string;
	makerTier?: string;
	takerTier?: string;
	makerRealizedPnl: string;
	takerRealizedPnl: string;
	makerOrderId: string;
	takerOrderId: string;
	price: string;
	qty: string;
	timestamp: number;
};

export type Result = {
	orderId: string;
	status: 'Open' | 'PartiallyFilled' | 'Filled' | 'Closed';
	filledQty: string;
	remainingQty: string;
	fills: MatchFill[];
};

export type AccountSnapshot = {
	userId: string;
	availableBalance: string;
	lockedBalance: string;
	positions: EnginePosition[];
};

export type EngineReply = {
	loopbackId: string;
	status?: 'accepted' | 'rejected';
	code?: string;
	message?: string;
	orderId?: string;
	initialMargin?: string;
	result?: Result;
	balanceUpdates?: Record<string, string>;
	positions?: EnginePosition[];
	openOrders?: EngineOpenOrder[];
	account?: AccountSnapshot;
	insuranceFund?: InsuranceFundSnapshot;
	liquidations?: LiquidationRecord[];
};

// serialize & deserialize a ToEngine stream command into safe Redis flat string
export function serializeEngineMessage(
	message: ToEngine & { loopbackId: string },
): Record<string, string> {
	const serialized: Record<string, string> = {};
	for (const [key, value] of Object.entries(message)) {
		if (value === undefined) continue;
		serialized[key] =
			typeof value === 'string'
				? value
				: typeof value === 'object'
					? JSON.stringify(value)
					: String(value);
	}
	return serialized;
}

export function deserializeEngineMessage(
	raw: Record<string, string>,
): ToEngine & { loopbackId: string } {
	if (raw.messageType === 'create_market') {
		let feeds: MarketFeedConfig[] = [];
		if (typeof raw.feeds === 'string' && raw.feeds.trim()) {
			feeds = JSON.parse(raw.feeds) as MarketFeedConfig[];
		}
		return {
			loopbackId: raw.loopbackId ?? '',
			submittedAt: raw.submittedAt,
			expiresAt: raw.expiresAt,
			messageType: 'create_market',
			marketId: raw.marketId ?? '',
			symbol: raw.symbol ?? '',
			feeds,
		};
	}

	if (raw.messageType === 'market_update') {
		return {
			loopbackId: raw.loopbackId ?? '',
			submittedAt: raw.submittedAt,
			expiresAt: raw.expiresAt,
			messageType: 'market_update',
			marketId: raw.marketId ?? '',
			indexPrice: raw.indexPrice ?? '',
			updatedAt: raw.updatedAt ?? '',
			...(raw.isOracleHealthy !== undefined
				? { isOracleHealthy: raw.isOracleHealthy === 'true' }
				: {}),
			...(raw.activeFeedCount !== undefined
				? { activeFeedCount: Number(raw.activeFeedCount) }
				: {}),
			...(raw.fundingRate !== undefined
				? { fundingRate: raw.fundingRate }
				: {}),
		};
	}

	if (raw.messageType === 'get_liquidations') {
		return {
			loopbackId: raw.loopbackId ?? '',
			submittedAt: raw.submittedAt,
			expiresAt: raw.expiresAt,
			messageType: 'get_liquidations',
			...(raw.marketId ? { marketId: raw.marketId } : {}),
			...(raw.userId ? { userId: raw.userId } : {}),
			...(raw.limit !== undefined && Number.isFinite(Number(raw.limit))
				? { limit: Number(raw.limit) }
				: {}),
		};
	}

	return raw as unknown as ToEngine & { loopbackId: string };
}
