import { Money } from '../../utils/money';
import type { Bid, MatchFill, OpenOrder, Orderbook } from '../order.types';

export function isPositiveDecimalString(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		/^\d+(\.\d+)?$/.test(value) &&
		new Money(value).gt(0)
	);
}

export function getSortedPrices(
	levels: Map<string, Bid>,
	takerSide: 'buy' | 'sell',
): string[] {
	return [...levels.keys()].sort((a, b) => {
		const priceA = new Money(a);
		const priceB = new Money(b);

		// buy - low to high, sell - high to low
		return takerSide === 'buy'
			? priceA.comparedTo(priceB)
			: priceB.comparedTo(priceA);
	});
}

export function getRestingOrderQtyForUser(
	levels: Map<string, Bid>,
	userId: string,
): Money {
	let total = new Money(0);
	for (const level of levels.values()) {
		for (const order of level.openOrders) {
			if (order.userId !== userId) continue;
			const remaining = new Money(order.qty).minus(order.filledQty);
			if (remaining.gt(0)) total = total.plus(remaining);
		}
	}
	return total;
}

export function consumeOrderReserve(
	order: OpenOrder,
	remainingField: 'remainingMargin' | 'remainingFeeReserve',
	initialField: 'initialMargin' | 'initialFeeReserve',
	fillQty: Money,
	isFinalFill: boolean,
): string {
	const currentRemaining = order[remainingField];
	if (currentRemaining === undefined) return '0';
	const remaining = new Money(currentRemaining);
	const proportional = new Money(order[initialField] ?? '0')
		.times(fillQty)
		.div(order.qty);
	const consumed = isFinalFill ? remaining : Money.min(remaining, proportional);
	order[remainingField] = remaining.minus(consumed).toFixed();
	return consumed.toFixed();
}

/** Find the best-priced, earliest-queued non-self maker satisfying the crossing predicate. */
export function findCrossableBestMaker(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	incomingUserId: string,
	crossesPrice: (candidatePrice: Money) => boolean,
): { price: string; maker: OpenOrder } | undefined {
	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	let best: { price: string; maker: OpenOrder } | undefined;

	for (const price of getSortedPrices(oppositeLevels, side)) {
		const level = oppositeLevels.get(price)!;

		const maker = level.openOrders.find(
			(order) =>
				order.userId !== incomingUserId &&
				new Money(order.qty).minus(order.filledQty).gt(0),
		);
		if (!maker) continue;

		const candidatePrice = new Money(price);
		if (!crossesPrice(candidatePrice)) continue;

		const isBetter =
			!best ||
			(side === 'buy'
				? candidatePrice.lte(best.price)
				: candidatePrice.gte(best.price));

		if (isBetter) {
			best = { price, maker };
		}
	}

	return best;
}

/** Apply a single matched fill to orderbook state, reserves, and lastTradedPrice. */
export function applyMatchFill(params: {
	orderbook: Orderbook;
	oppositeLevels: Map<string, Bid>;
	price: string;
	maker: OpenOrder;
	incoming: OpenOrder;
	side: 'buy' | 'sell';
	fillQty: Money;
	incomingFinal: boolean;
	makerFinal: boolean;
	takerLeverage: string;
	consumeTakerReserves: boolean;
}): MatchFill {
	const {
		orderbook,
		oppositeLevels,
		price,
		maker,
		incoming,
		side,
		fillQty,
		incomingFinal,
		makerFinal,
		takerLeverage,
		consumeTakerReserves,
	} = params;
	const level = oppositeLevels.get(price)!;

	const takerReservedMargin = consumeTakerReserves
		? consumeOrderReserve(
				incoming,
				'remainingMargin',
				'initialMargin',
				fillQty,
				incomingFinal,
			)
		: '0';
	const takerReservedFee = consumeTakerReserves
		? consumeOrderReserve(
				incoming,
				'remainingFeeReserve',
				'initialFeeReserve',
				fillQty,
				incomingFinal,
			)
		: '0';
	const makerReservedMargin = consumeOrderReserve(
		maker,
		'remainingMargin',
		'initialMargin',
		fillQty,
		makerFinal,
	);
	const makerReservedFee = consumeOrderReserve(
		maker,
		'remainingFeeReserve',
		'initialFeeReserve',
		fillQty,
		makerFinal,
	);

	incoming.filledQty = new Money(incoming.filledQty).plus(fillQty).toFixed();
	maker.filledQty = new Money(maker.filledQty).plus(fillQty).toFixed();
	level.availableQty = new Money(level.availableQty).minus(fillQty).toFixed();

	// Remove fully filled maker orders while preserving FIFO order.
	level.openOrders = level.openOrders.filter((order) =>
		new Money(order.qty).minus(order.filledQty).gt(0),
	);
	if (level.openOrders.length === 0) {
		oppositeLevels.delete(price);
	}

	orderbook.lastTradedPrice = new Money(price).toNumber();

	return {
		id: crypto.randomUUID(),
		marketId: orderbook.marketId,
		symbol: orderbook.symbol,
		makerId: maker.userId,
		takerId: incoming.userId,
		makerOrderId: maker.originalOrderId,
		takerOrderId: incoming.originalOrderId,
		takerSide: side,
		price,
		qty: fillQty.toFixed(),
		makerLeverage: maker.leverage,
		takerLeverage,
		makerReservedMargin,
		takerReservedMargin,
		makerReservedFee,
		takerReservedFee,
		makerFee: '0',
		takerFee: '0',
		makerRealizedPnl: '0',
		takerRealizedPnl: '0',
		timestamp: Date.now(),
	};
}

export function resolveOrderStatus(
	incomingQty: string,
	remainingQty: Money,
	timeInForce: 'gtc' | 'ioc' | 'fok',
): 'Filled' | 'Open' | 'Closed' | 'PartiallyFilled' {
	if (remainingQty.isZero()) return 'Filled';
	if (remainingQty.equals(incomingQty)) {
		return timeInForce === 'gtc' ? 'Open' : 'Closed';
	}
	return 'PartiallyFilled';
}
