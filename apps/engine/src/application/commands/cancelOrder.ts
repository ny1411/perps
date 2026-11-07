import type { ToEngine } from 'commons';

import { Money } from '../../utils/money';
import type { Bid } from '../../domain/order.types';
import { rejectOrder } from '../../utils/rejectOrder';
import { balances, orderbooks } from '../../domain/orderbook';
import { publisher } from '../../infrastructure/redis/client';

type cancelOrderMessage = Extract<ToEngine, { messageType: 'cancel_order' }>;

export async function handleCancelOrder(
	message: cancelOrderMessage,
	loopbackId: string,
) {
	const marketId = message.marketId;
	const orderId = message.orderId;
	const userId = message.userId;

	// find the orderbook from a specific market
	const orderbook = orderbooks.find((book) => book.marketId === marketId);
	if (!orderbook) {
		await rejectOrder('Market not found in engine', loopbackId);
		return;
	}

	const balance = balances.get(message.userId);

	async function removeOrder(offers: Map<string, Bid>): Promise<boolean> {
		for (const [price, offer] of offers.entries()) {
			const offerIndex = offer.openOrders.findIndex(
				(order) => order.originalOrderId === orderId && order.userId === userId,
			);
			if (offerIndex === -1) continue;

			const order = offer.openOrders[offerIndex]!;

			if (!balance) {
				console.error('Cannot cancel order: balance missing for order owner', {
					userId: order.userId,
					orderId: order.originalOrderId,
				});

				await rejectOrder(
					'Account state inconsistent; cancellation requires review',
					loopbackId,
				);
				continue;
			}

			offer.openOrders.splice(offerIndex, 1);
			if (offer.openOrders.length === 0) offers.delete(price);

			const remainingQty = new Money(order.qty).minus(order.filledQty);
			const releasedMargin = new Money(order.initialMargin ?? '0')
				.times(remainingQty)
				.div(order.qty);

			balance.locked = new Money(balance.locked)
				.minus(releasedMargin)
				.toFixed();

			balance.available = new Money(balance.available)
				.plus(releasedMargin)
				.toFixed();

			return true;
		}
		return false;
	}

	const orderFound = removeOrder(orderbook.bids) || removeOrder(orderbook.asks);

	if (!orderFound) {
		await rejectOrder('Order not found', loopbackId);
		return;
	}

	await publisher.xAdd('to-backend', '*', {
		loopbackId: loopbackId,
		status: 'accepted',
	});
}
