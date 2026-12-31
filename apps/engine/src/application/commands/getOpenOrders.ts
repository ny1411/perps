import type { EngineOpenOrder, ToEngine } from 'commons';
import { getSortedPrices } from '../../domain/matching/bookHelpers';
import type { Bid } from '../../domain/order.types';
import { orderbooks } from '../../domain/orderbook';
import { publisher } from '../../infrastructure/redis/client';
import { Money } from '../../utils/money';

type GetOpenOrdersMessage = Extract<
	ToEngine,
	{ messageType: 'get_open_orders' }
> & {
	loopbackId: string;
};

function collectSideOpenOrders(
	levels: Map<string, Bid>,
	side: 'buy' | 'sell',
	userId: string,
	marketId: string,
	symbol: string,
): EngineOpenOrder[] {
	const results: EngineOpenOrder[] = [];
	const sortedPrices = getSortedPrices(
		levels,
		side === 'buy' ? 'sell' : 'buy',
	);

	for (const price of sortedPrices) {
		const level = levels.get(price);
		if (!level) continue;
		for (const order of level.openOrders) {
			if (order.userId !== userId) continue;
			const remaining = new Money(order.qty).minus(order.filledQty);
			if (!remaining.gt(0)) continue;
			results.push({
				orderId: order.originalOrderId,
				marketId,
				symbol,
				side,
				price,
				qty: order.qty,
				filledQty: order.filledQty,
				remainingQty: remaining.toFixed(),
				leverage: order.leverage,
				status: new Money(order.filledQty).gt(0) ? 'PartiallyFilled' : 'Open',
			});
		}
	}

	return results;
}

/**
 * Collects all active resting orders belonging to a user across all markets or one market.
 */
export function getUserOpenOrders(
	userId: string,
	marketId?: string,
): EngineOpenOrder[] {
	const openOrders: EngineOpenOrder[] = [];
	for (const book of orderbooks) {
		if (marketId && book.marketId !== marketId) continue;
		openOrders.push(
			...collectSideOpenOrders(
				book.bids,
				'buy',
				userId,
				book.marketId,
				book.symbol,
			),
			...collectSideOpenOrders(
				book.asks,
				'sell',
				userId,
				book.marketId,
				book.symbol,
			),
		);
	}
	return openOrders;
}

/**
 * Handles `get_open_orders` engine RPC commands and replies on `to-backend`.
 */
export async function handleGetOpenOrders(message: GetOpenOrdersMessage) {
	const openOrders = getUserOpenOrders(message.userId, message.marketId);

	await publisher.xAdd('to-backend', '*', {
		loopbackId: message.loopbackId,
		status: 'accepted',
		openOrders: JSON.stringify(openOrders),
	});
}
