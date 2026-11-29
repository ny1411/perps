import type { ToEngine } from 'commons';

import { Money } from '../../utils/money';
import type { Bid } from '../../domain/order.types';
import { rejectOrder } from '../../utils/rejectOrder';
import { balances, orderbooks } from '../../domain/orderbook';
import { publisher } from '../../infrastructure/redis/client';

type cancelOrderMessage = Extract<ToEngine, { messageType: 'cancel_order' }> & {
	loopbackId: string;
};

export async function handleCancelOrder(
	message: cancelOrderMessage,
	options?: { isReplay?: boolean },
) {
	const marketId = message.marketId;
	const orderId = message.orderId;
	const userId = message.userId;

	// find the orderbook from a specific market
	const orderbook = orderbooks.find((book) => book.marketId === marketId);
	if (!orderbook) {
		if (!options?.isReplay) {
			await rejectOrder('Market not found in engine', message.loopbackId);
		}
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

				inconsistentBalance = true;
				if (!options?.isReplay) {
					await rejectOrder(
						'Account state inconsistent; cancellation requires review',
						message.loopbackId,
					);
				}
				return false;
			}

			const remainingQty = new Money(order.qty).minus(order.filledQty);
			const releasedMargin =
				order.remainingMargin !== undefined
					? new Money(order.remainingMargin)
					: new Money(order.initialMargin ?? '0')
							.times(remainingQty)
							.div(order.qty);
			const releasedFeeReserve =
				order.remainingFeeReserve !== undefined
					? new Money(order.remainingFeeReserve)
					: new Money(0);
			const totalReleased = releasedMargin.plus(releasedFeeReserve);
			order.remainingMargin = '0';
			order.remainingFeeReserve = '0';

			offer.openOrders.splice(offerIndex, 1);
			offer.availableQty = new Money(offer.availableQty)
				.minus(remainingQty)
				.toFixed();
			if (offer.openOrders.length === 0) offers.delete(price);

			balance.locked = new Money(balance.locked)
				.minus(totalReleased)
				.toFixed();

			balance.available = new Money(balance.available)
				.plus(totalReleased)
				.toFixed();

			return true;
		}
		return false;
	}

	let inconsistentBalance = false;
	const orderFound =
		(await removeOrder(orderbook.bids)) || (await removeOrder(orderbook.asks));

	if (!orderFound) {
		if (!options?.isReplay && !inconsistentBalance) {
			await rejectOrder('Order not found', message.loopbackId);
		}
		return;
	}

	if (options?.isReplay) return;

	await publisher.xAdd('to-backend', '*', {
		loopbackId: message.loopbackId,
		status: 'accepted',
	});
}
