import { Money } from '../../utils/money';
import type { MatchFill, OpenOrder, Orderbook } from '../order.types';
import {
	applyMatchFill,
	findCrossableBestMaker,
	getSortedPrices,
	resolveOrderStatus,
} from './bookHelpers';
import {
	computeMarketFillAllocation,
	getMarketPriceBound,
	getOppositePositionState,
} from './marginPlanning';

export function getMarketExecutableQty(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	availableBalance: string,
	leverage: string,
	incomingUserId?: string,
	takerFeeRate?: Money,
) {
	const priceBound = getMarketPriceBound(orderbook, side);
	if (!priceBound) return new Money(0);

	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	const prices = getSortedPrices(oppositeLevels, side);

	const oppositePos = getOppositePositionState(
		incomingUserId,
		orderbook.marketId,
		side,
	);
	let availableMargin = new Money(availableBalance);
	let executableQty = new Money(0);

	for (const price of prices) {
		const candidatePrice = new Money(price);
		const crosses =
			side === 'buy'
				? candidatePrice.lte(priceBound)
				: candidatePrice.gte(priceBound);
		if (!crosses) break;

		for (const order of oppositeLevels.get(price)!.openOrders) {
			if (incomingUserId && order.userId === incomingUserId) continue;
			const orderRemaining = new Money(order.qty).minus(order.filledQty);
			if (!orderRemaining.gt(0)) continue;

			const allocation = computeMarketFillAllocation(
				orderRemaining,
				orderRemaining,
				oppositePos,
				availableMargin,
				price,
				leverage,
				takerFeeRate,
			);
			if (!allocation) return executableQty;

			executableQty = executableQty.plus(allocation.fillQty);
			oppositePos.qty = oppositePos.qty.minus(allocation.usedClose);
			oppositePos.margin = oppositePos.margin.minus(
				allocation.releasedPosMargin,
			);
			availableMargin = allocation.nextRemainingAvailable;

			if (!oppositePos.qty.gt(0) && !availableMargin.gt(0)) {
				return executableQty;
			}
		}
	}
	return executableQty;
}

export function marketMatchMaker(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	_userBalance: string,
	_leverage: string,
	incoming: OpenOrder,
	fixedPriceBound?: Money,
) {
	const priceBound = fixedPriceBound ?? getMarketPriceBound(orderbook, side);
	if (!priceBound) return undefined;

	return findCrossableBestMaker(orderbook, side, incoming.userId, (candidate) =>
		side === 'buy' ? candidate.lte(priceBound) : candidate.gte(priceBound),
	);
}

export async function matchMarketOrder(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	incoming: OpenOrder,
	userBalance: { available: string; locked: string },
	leverage: string,
	timeInForce: 'ioc' | 'fok',
	takerFeeRate?: Money,
) {
	if (
		timeInForce === 'fok' &&
		getMarketExecutableQty(
			orderbook,
			side,
			userBalance.available,
			leverage,
			incoming.userId,
			takerFeeRate,
		).lt(incoming.qty)
	) {
		return {
			error: 'FOK order was unable to execute',
			orderId: incoming.originalOrderId,
			status: 'Closed',
			filledQty: incoming.filledQty,
			remainingQty: incoming.qty,
		};
	}

	const priceBound = getMarketPriceBound(orderbook, side);
	if (!priceBound) {
		return timeInForce === 'fok'
			? {
					error: 'FOK order was unable to execute',
					orderId: incoming.originalOrderId,
					status: 'Closed',
					filledQty: incoming.filledQty,
					remainingQty: incoming.qty,
				}
			: {
					orderId: incoming.originalOrderId,
					status: 'Closed',
					filledQty: incoming.filledQty,
					remainingQty: incoming.qty,
					fills: [] as MatchFill[],
					initialMargin: '0',
				};
	}

	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	const fills: MatchFill[] = [];
	let initialMargin = new Money(0);

	const oppositePos = getOppositePositionState(
		incoming.userId,
		orderbook.marketId,
		side,
	);
	let remainingAvailable = new Money(userBalance.available);

	while (new Money(incoming.qty).minus(incoming.filledQty).gt(0)) {
		const match = marketMatchMaker(
			orderbook,
			side,
			userBalance.available,
			leverage,
			incoming,
			priceBound,
		);
		if (!match) break;

		const { price, maker } = match;
		const incomingRemaining = new Money(incoming.qty).minus(incoming.filledQty);
		const makerRemaining = new Money(maker.qty).minus(maker.filledQty);

		// Size close vs. open legs without mutating userBalance mid-loop.
		const allocation = computeMarketFillAllocation(
			incomingRemaining,
			makerRemaining,
			oppositePos,
			remainingAvailable,
			price,
			leverage,
			takerFeeRate,
		);
		if (!allocation) break;

		oppositePos.qty = oppositePos.qty.minus(allocation.usedClose);
		oppositePos.margin = oppositePos.margin.minus(allocation.releasedPosMargin);
		remainingAvailable = allocation.nextRemainingAvailable;
		initialMargin = initialMargin.plus(allocation.fillMargin);

		fills.push(
			applyMatchFill({
				orderbook,
				oppositeLevels,
				price,
				maker,
				incoming,
				side,
				fillQty: allocation.fillQty,
				incomingFinal: incomingRemaining.equals(allocation.fillQty),
				makerFinal: makerRemaining.equals(allocation.fillQty),
				takerLeverage: leverage,
				consumeTakerReserves: false, // market orders didn't pre-lock in balance.locked
			}),
		);
	}

	const remainingQty = new Money(incoming.qty).minus(incoming.filledQty);

	return {
		orderId: incoming.originalOrderId,
		status: resolveOrderStatus(incoming.qty, remainingQty, timeInForce),
		filledQty: incoming.filledQty,
		remainingQty: remainingQty.toFixed(),
		fills,
		initialMargin: initialMargin.toFixed(),
	};
}
