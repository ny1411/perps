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

export type ToEngine =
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
			wssURL: string;
			httpsURL: string;
			symbol: string;
	  }
	| {
			messageType: 'market_update';
			marketId: string;
			markPrice: string;
			updatedAt: string;
	  }
	| {
			messageType: 'get_positions';
			userId: string;
			marketId?: string;
	  };

export type CreateOrderCommand = CreateOrder;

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

export type EngineReply = {
	loopbackId: string;
	status?: 'accepted' | 'rejected';
	message?: string;
	orderId?: string;
	initialMargin?: string;
	result?: Result;
	balanceUpdates?: Record<string, string>;
	positions?: EnginePosition[];
};
