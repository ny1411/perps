import { Money } from '../../utils/money';
import type { MatchFill, OpenOrder, Orderbook } from '../order.types';
import {
	applyMatchFill,
	findCrossableBestMaker,
	getSortedPrices,
	resolveOrderStatus,
} from './bookHelpers';

export function getLimitExecutableQty(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	limitPrice: string,
	incomingUserId?: string,
) {
	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	let executableQty = new Money(0);

	for (const price of getSortedPrices(oppositeLevels, side)) {
		const candidatePrice = new Money(price);
		const crosses =
			side === 'buy'
				? candidatePrice.lte(limitPrice)
				: candidatePrice.gte(limitPrice);

		if (!crosses) break;

		for (const order of oppositeLevels.get(price)!.openOrders) {
			if (incomingUserId && order.userId === incomingUserId) continue;
			const orderRemaining = new Money(order.qty).minus(order.filledQty);
			if (orderRemaining.gt(0)) {
				executableQty = executableQty.plus(orderRemaining);
			}
		}
	}

	return executableQty;
}

export function limitMatchMaker(
	incomingUserId: string,
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	limitPrice: string,
) {
	return findCrossableBestMaker(orderbook, side, incomingUserId, (candidate) =>
		side === 'buy' ? candidate.lte(limitPrice) : candidate.gte(limitPrice),
	);
}

export async function matchLimitOrder(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	limitPrice: string,
	incoming: OpenOrder,
	timeInForce: 'gtc' | 'ioc' | 'fok',
) {
	if (
		timeInForce === 'fok' &&
		getLimitExecutableQty(orderbook, side, limitPrice, incoming.userId).lt(
			incoming.qty,
		)
	) {
		return {
			error: 'FOK order was unable to execute',
			orderId: incoming.originalOrderId,
			status: 'Closed',
			filledQty: '0',
			remainingQty: incoming.qty,
		};
	}

	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	const ownLevels = side === 'buy' ? orderbook.bids : orderbook.asks;

	const fills: MatchFill[] = [];
	while (new Money(incoming.qty).minus(incoming.filledQty).gt(0)) {
		const match = limitMatchMaker(incoming.userId, orderbook, side, limitPrice);
		if (!match) break;

		const { price, maker } = match;
		const incomingRemaining = new Money(incoming.qty).minus(incoming.filledQty);
		const makerRemaining = new Money(maker.qty).minus(maker.filledQty);
		const fillQty = Money.min(incomingRemaining, makerRemaining);

		fills.push(
			applyMatchFill({
				orderbook,
				oppositeLevels,
				price,
				maker,
				incoming,
				side,
				fillQty,
				incomingFinal: incomingRemaining.equals(fillQty),
				makerFinal: makerRemaining.equals(fillQty),
				takerLeverage: incoming.leverage,
				consumeTakerReserves: true,
			}),
		);
	}

	const remainingQty = new Money(incoming.qty).minus(incoming.filledQty);

	// gtc - unfilled remainder becomes resting liquidity
	if (remainingQty.gt(0) && timeInForce === 'gtc') {
		const price = new Money(limitPrice).toFixed();
		const level = ownLevels.get(price) ?? {
			availableQty: '0',
			openOrders: [],
		};

		level.availableQty = new Money(level.availableQty)
			.plus(remainingQty)
			.toFixed();
		level.openOrders.push(incoming);
		ownLevels.set(price, level);
	}

	return {
		orderId: incoming.originalOrderId,
		status: resolveOrderStatus(incoming.qty, remainingQty, timeInForce),
		filledQty: incoming.filledQty,
		remainingQty: remainingQty.toFixed(),
		fills,
	};
}
