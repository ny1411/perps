export type OpenOrder = {
	userId: string;
	originalOrderId: string;
	qty: string;
	filledQty: string;
	initialMargin?: string;
	leverage?: string;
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
	marketId: string;
	symbol: string;
}

export type Balance = Map<string, { available: string; locked: string }>;

export type MatchFill = {
	marketId: string;
	makerId: string;
	takerId: string;
	makerOrderId: string;
	takerOrderId: string;
	price: string;
	qty: string;
};
