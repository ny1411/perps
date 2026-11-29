import type { Balance, MatchFill, Orderbook, Position } from './order.types';

export const orderbooks: Orderbook[] = [];
export const balances: Balance = new Map();
export const positions: Map<string, Position> = new Map();
export const fillsByMarket: Map<string, MatchFill[]> = new Map();

export const getPositionKey = (userId: string, marketId: string) =>
	`${userId}:${marketId}`;
