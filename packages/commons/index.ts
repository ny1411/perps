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
	  };

export type CreateOrderCommand = CreateOrder;

type MatchFill = {
	marketId: string;
	makerId: string;
	takerId: string;
	makerOrderId: string;
	takerOrderId: string;
	price: string;
	qty: string;
};

export type Result = {
	orderId: string;
	status: 'Open' | 'PartiallyFilled' | 'Filled';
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
};
