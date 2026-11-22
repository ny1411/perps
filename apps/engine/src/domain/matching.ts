import { Money } from '../utils/money';
import type { Bid, MatchFill, OpenOrder, Orderbook } from './order.types';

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

export function getLimitExecutableQty(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	limitPrice: string,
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
			const orderRemaining = new Money(order.qty).minus(order.filledQty);
			if (orderRemaining.gt(0))
				executableQty = executableQty.plus(orderRemaining);
		}
	}

	return executableQty;
}

export function getMarketExecutableQty(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	availableBalance: string,
	leverage: string,
) {
	const asks = getSortedPrices(orderbook.asks, 'buy');
	const bids = getSortedPrices(orderbook.bids, 'sell');

	if (asks.length === 0 || bids.length === 0) return new Money(0);

	// (best bid + best ask)/ 2
	const markPrice = new Money(bids[0]!).plus(asks[0]!).div(2);
	const slippage = new Money('0.025');
	const priceBound =
		side === 'buy'
			? markPrice.times(new Money(1).plus(slippage))
			: markPrice.times(new Money(1).minus(slippage));

	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	const prices = getSortedPrices(oppositeLevels, side);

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
			const orderRemaining = new Money(order.qty).minus(order.filledQty);
			if (!orderRemaining.gt(0)) continue;

			// user can buy number of qty = margin * leverage / price
			const affordableQty = availableMargin.times(leverage).div(price);
			const fillQty = Money.min(orderRemaining, affordableQty);
			if (!fillQty.gt(0)) return executableQty;

			executableQty = executableQty.plus(fillQty);
			availableMargin = availableMargin.minus(
				new Money(price).times(fillQty).div(leverage),
			);

			if (!availableMargin.gt(0)) return executableQty;
		}
	}
	return executableQty;
}

export function limitMatchMaker(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	limitPrice: string,
) {
	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	let best: { price: string; maker: OpenOrder } | undefined;

	// iterate over complete opposite orderbook to and get best price
	for (const price of getSortedPrices(oppositeLevels, side)) {
		const level = oppositeLevels.get(price)!;

		const maker = level.openOrders.find((order) =>
			new Money(order.qty).minus(order.filledQty).gt(0),
		);
		if (!maker) continue;

		// price eligibility
		const candidatePrice = new Money(price);
		const crosses =
			side === 'buy'
				? candidatePrice.lte(limitPrice) // get lower
				: candidatePrice.gte(limitPrice); // get higher

		if (!crosses) continue;

		// price time priority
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

export async function matchLimitOrder(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	limitPrice: string,
	incoming: OpenOrder,
	timeInForce: 'gtc' | 'ioc' | 'fok',
) {
	if (
		timeInForce === 'fok' &&
		getLimitExecutableQty(orderbook, side, limitPrice).lt(incoming.qty)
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
		const match = limitMatchMaker(orderbook, side, limitPrice);

		if (!match) break;

		const { price, maker } = match;
		const level = oppositeLevels.get(price)!;

		// handle partial fills
		const incomingRemaining = new Money(incoming.qty).minus(incoming.filledQty);
		const makerRemaining = new Money(maker.qty).minus(maker.filledQty);

		const fillQty = Money.min(incomingRemaining, makerRemaining);

		incoming.filledQty = new Money(incoming.filledQty).plus(fillQty).toFixed();
		maker.filledQty = new Money(maker.filledQty).plus(fillQty).toFixed();

		// book update -> remove filled orders
		level.availableQty = new Money(level.availableQty).minus(fillQty).toFixed();

		fills.push({
			marketId: orderbook.marketId,
			makerId: maker.userId,
			takerId: incoming.userId,
			makerOrderId: maker.originalOrderId,
			takerOrderId: incoming.originalOrderId,
			price,
			qty: fillQty.toFixed(),
		});

		// remove fully filled orders while preserving FIFO order.
		level.openOrders = level.openOrders.filter((order) =>
			new Money(order.qty).minus(order.filledQty).gt(0),
		);

		if (level.openOrders.length === 0) {
			oppositeLevels.delete(price);
		}

		orderbook.lastTradedPrice = new Money(price).toNumber();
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

		// preserve original qty and cumulative filledQty.
		level.openOrders.push(incoming);
		ownLevels.set(price, level);
	}

	const status = remainingQty.isZero()
		? 'Closed'
		: remainingQty.equals(incoming.qty)
			? 'Filled'
			: 'PartiallyFilled';

	return {
		orderId: incoming.originalOrderId,
		status,
		filledQty: incoming.filledQty,
		remainingQty: remainingQty.toFixed(),
		fills,
	};
}

export function marketMatchMaker(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	userBalance: string,
	leverage: string,
	incoming: OpenOrder,
) {
	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	let best: { price: string; maker: OpenOrder } | undefined;

	// iterate over complete opposite orderbook to and get best price
	for (const price of getSortedPrices(oppositeLevels, side)) {
		const level = oppositeLevels.get(price)!;

		const maker = level.openOrders.find((order) =>
			new Money(order.qty).minus(order.filledQty).gt(0),
		);
		if (!maker) continue;

		// price eligibility with 2.5% slippage
		const bestAskPrice = new Money(getSortedPrices(orderbook.asks, 'buy')[0]!);
		const bestBidPrice = new Money(getSortedPrices(orderbook.bids, 'sell')[0]!);
		const markPrice = bestBidPrice.plus(bestAskPrice).div(2);
		const slippage = new Money('0.025');

		const priceBound =
			side === 'buy'
				? markPrice.times(new Money(1).plus(slippage))
				: markPrice.times(new Money(1).minus(slippage));

		const candidatePrice = new Money(price);
		const crosses =
			side === 'buy'
				? candidatePrice.lte(priceBound) // get lower
				: candidatePrice.gte(priceBound); // get higher

		if (!crosses) continue;

		// price time priority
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

export async function matchMarketOrder(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	incoming: OpenOrder,
	userBalance: { available: string; locked: string },
	leverage: string,
	timeInForce: 'ioc' | 'fok',
) {
	if (
		timeInForce === 'fok' &&
		getMarketExecutableQty(orderbook, side, userBalance.available, leverage).lt(
			incoming.qty,
		)
	) {
		return {
			error: 'FOK order was unable to execute',
			orderId: incoming.originalOrderId,
			status: 'Closed',
			filledQty: incoming.filledQty,
			remainingQty: incoming.qty,
		};
	}

	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	const ownLevels = side === 'buy' ? orderbook.bids : orderbook.asks;

	const fills: MatchFill[] = [];
	let initialMargin = new Money(0);

	while (new Money(incoming.qty).minus(incoming.filledQty).gt(0)) {
		const match = marketMatchMaker(
			orderbook,
			side,
			userBalance.available,
			leverage,
			incoming,
		);

		if (!match) break;

		const { price, maker } = match;
		const level = oppositeLevels.get(price)!;

		// handle partial fills
		const incomingRemaining = new Money(incoming.qty).minus(incoming.filledQty);
		const makerRemaining = new Money(maker.qty).minus(maker.filledQty);
		const availableMargin = new Money(userBalance.available);

		// calculate affordable (required margin = price * qty / leverage)
		const affordableQty = availableMargin.times(leverage).div(price);
		const fillQty = Money.min(
			incomingRemaining,
			Money.min(makerRemaining, affordableQty),
		);

		if (!fillQty.gt(0)) break;

		// calculate initial margin = price * qty / leverage (using decimal.js)
		const fillMargin = new Money(price).times(fillQty).div(leverage);
		initialMargin = initialMargin.plus(fillMargin);

		// Reserve once, before matching. Makers already reserved their margin.
		userBalance.available = availableMargin.minus(fillMargin).toFixed();

		userBalance.locked = new Money(userBalance.locked)
			.plus(fillMargin)
			.toFixed();

		incoming.filledQty = new Money(incoming.filledQty).plus(fillQty).toFixed();
		maker.filledQty = new Money(maker.filledQty).plus(fillQty).toFixed();

		// book update -> remove filled orders
		level.availableQty = new Money(level.availableQty).minus(fillQty).toFixed();

		fills.push({
			marketId: orderbook.marketId,
			makerId: maker.userId,
			takerId: incoming.userId,
			makerOrderId: maker.originalOrderId,
			takerOrderId: incoming.originalOrderId,
			price,
			qty: fillQty.toFixed(),
		});

		// remove fully filled orders while preserving FIFO order.
		level.openOrders = level.openOrders.filter((order) =>
			new Money(order.qty).minus(order.filledQty).gt(0),
		);

		if (level.openOrders.length === 0) {
			oppositeLevels.delete(price);
		}

		orderbook.lastTradedPrice = new Money(price).toNumber();
	}

	const remainingQty = new Money(incoming.qty).minus(incoming.filledQty);

	const status = remainingQty.isZero()
		? 'Closed'
		: remainingQty.equals(incoming.qty)
			? 'Filled'
			: 'PartiallyFilled';

	return {
		orderId: incoming.originalOrderId,
		status,
		filledQty: incoming.filledQty,
		remainingQty: remainingQty.toFixed(),
		fills,
		initialMargin: initialMargin.toFixed(),
	};
}
