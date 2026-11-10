export type ToEngine =
	| {
			messageType: 'onramp';
			userId: string;
			amount: string;
	  }
	| {
			messageType: 'create_order';
			price?: string;
			qty: string;
			side: 'buy' | 'sell';
			marketId: string;
			type: 'limit' | 'market';
			leverage?: string;
			orderId: string;
			userId: string;
	  }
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

type CreateOrder = {
	messageType: 'create_order';
	userId: string;
	orderId: string;
	marketId: string;
	side: 'buy' | 'sell';
	qty: string;
	leverage?: string;
};

export type CreateOrderCommand = CreateOrder &
	({ type: 'limit'; price: string } | { type: 'market'; price?: never });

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
