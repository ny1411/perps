import type { Orderbook } from './order.types';

export const orderbooks: Orderbook[] = [];
export const balances: Map<
	string,
	{
		available: string;
		locked: string;
	}
> = new Map();
