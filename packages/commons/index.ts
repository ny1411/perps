export type ToEngine =
	| {
			messageType: 'onramp';
			userId: string;
			amount: string;
	  }
	| {
			messageType: 'create_order';
			price: string;
			qty: string;
			side: 'buy' | 'sell';
			marketId: string;
			type: 'limit' | 'market';
			leverage: string;
			orderId: string;
			userId: string;
	  }
	| {
			messageType: 'cancel_order';
			orderId: string;
			userId: string;
	  }
	| {
			messageType: 'create_market';
			marketId: string;
	  };

export type EngineReply = {
	loopbackId: string;
	status?: 'accepted' | 'rejected';
	message?: string;
	orderId?: string;
	initialMargin?: string;
};
