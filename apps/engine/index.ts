import { createClient } from 'redis';
import type { ToEngine } from 'commons';
import Decimal from 'decimal.js';

const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const publisher = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const Money = Decimal.clone({ precision: 40 });

// run only once, when engine has to setup
// client.xGroupCreate('engine', 'engine', '$', {
// 	MKSTREAM: true,
// });

console.log('Engine started');

type OpenOrder = {
	userId: string;
	originalOrderId: string;
	qty: string;
	filledQty: string;
	initialMargin?: string;
	leverage?: string;
};

type Bid = {
	availableQty: string;
	openOrders: OpenOrder[];
};

type Ask = Bid;

interface Orderbook {
	bids: Map<string, Bid>;
	asks: Map<string, Ask>;
	lastTradedPrice: number;
	marketId: string;
}

type MatchFill = {
	marketId: string;
	makerId: string;
	takerId: string;
	makerOrderId: string;
	takerOrderId: string;
	price: string;
	qty: string;
};

const orderbooks: Orderbook[] = [];
const balances: Map<string, { available: string; locked: string }> = new Map();

function getSortedPrices(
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

function limitMatchMaker(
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

function matchLimitOrder(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	limitPrice: string,
	incoming: OpenOrder,
) {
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

	// unfilled remainder becomes resting liquidity
	if (remainingQty.gt(0)) {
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
		? 'Filled'
		: new Money(incoming.filledQty).gt(0)
			? 'PartiallyFilled'
			: 'Open';

	return {
		orderId: incoming.originalOrderId,
		status,
		filledQty: incoming.filledQty,
		remainingQty: remainingQty.toFixed(),
		fills,
	};
}

function marketMatchMaker(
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
		const referencePrice = bestBidPrice.plus(bestAskPrice).div(2);
		const slippage = new Money('0.025');

		const priceBound =
			side === 'buy'
				? referencePrice.times(new Money(1).plus(slippage))
				: referencePrice.times(new Money(1).minus(slippage));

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

async function matchMarketOrder(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
	incoming: OpenOrder,
	userBalance: { available: string; locked: string },
	leverage: string,
) {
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
		const fillQty = Money.min(incomingRemaining, makerRemaining);

		// calculate initial margin = price * qty / leverage (using decimal.js)
		const fillMargin = new Money(price).times(fillQty).div(leverage);
		initialMargin = initialMargin.plus(fillMargin);

		const balance = userBalance;
		if (!balance || new Money(balance.available).lt(fillMargin)) {
			return {
				error: 'Insufficient available balance',
			};
		}
		// Reserve once, before matching. Makers already reserved their margin.
		balance.available = new Money(balance.available)
			.minus(fillMargin)
			.toFixed();

		balance.locked = new Money(balance.locked).plus(fillMargin).toFixed();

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

	// unfilled remainder becomes resting liquidity
	if (remainingQty.gt(0)) {
		const price = new Money(userBalance.available).toFixed();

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
		? 'Filled'
		: new Money(incoming.filledQty).gt(0)
			? 'PartiallyFilled'
			: 'Open';

	return {
		orderId: incoming.originalOrderId,
		status,
		filledQty: incoming.filledQty,
		remainingQty: remainingQty.toFixed(),
		fills,
		initialMargin: initialMargin.toFixed(),
	};
}

while (1) {
	const response = await client.xReadGroup(
		'engine',
		'engine',
		[
			{
				key: 'engine',
				id: '>',
			},
		],
		{
			BLOCK: 0,
			COUNT: 1,
		},
	);

	if (!response) {
		console.log('Nothing found');
		continue;
	}

	const message: {
		loopbackId: string;
	} & ToEngine = response[0]!.messages[0].message;

	const rejectOrder = (reason: string) =>
		publisher.xAdd('to-backend', '*', {
			loopbackId: message.loopbackId,
			status: 'rejected',
			message: reason,
		});

	if (message.messageType == 'create_market') {
		console.log('Creating new market');
		const existing = orderbooks.find(
			(book) => book.marketId === message.marketId,
		);

		if (!existing) {
			orderbooks.push({
				bids: new Map(),
				asks: new Map(),
				lastTradedPrice: -1,
				marketId: message.marketId,
			});
		}
		console.log('Created new market');

		await publisher.xAdd('to-backend', '*', {
			status: 'accepted',
			loopbackId: message.loopbackId,
		});
	}

	if (message.messageType == 'onramp') {
		const balance = balances.get(message.userId);

		if (balance) {
			// Onramp sends the new total, which includes funds already locked.
			balance.available = new Money(message.amount)
				.minus(balance.locked)
				.toFixed();
		} else {
			balances.set(message.userId, {
				available: message.amount,
				locked: '0',
			});
		}

		await publisher.xAdd('to-backend', '*', {
			loopbackId: message.loopbackId,
			status: 'accepted',
		});
	}

	if (message.messageType == 'create_order') {
		console.log('Engine is creating order');

		const positiveDecimalCheck = (value: unknown): value is string =>
			typeof value === 'string' &&
			/^\d+(\.\d+)?$/.test(value) &&
			new Money(value).gt(0);

		// find the orderbook from a specific market
		const orderbook = orderbooks.find(
			(book) => book.marketId === message.marketId,
		);

		if (!orderbook) {
			await rejectOrder('Market not found in engine');
			continue;
		}

		switch (message.type) {
			case 'limit': {
				console.log('Inside limit order');
				if (
					message.type !== 'limit' ||
					(message.side !== 'buy' && message.side !== 'sell') ||
					!positiveDecimalCheck(message.price) ||
					!positiveDecimalCheck(message.qty) ||
					!positiveDecimalCheck(message.leverage) ||
					new Money(message.leverage).lt(1) // check leverage < 1
				) {
					await rejectOrder(
						'Use a limit order with positive decimal strings and leverage of at least 1',
					);
					continue;
				}

				// calculate initial margin = price * qty / leverage (using decimal.js)
				const initialMargin = new Money(message.price)
					.times(message.qty)
					.div(message.leverage);

				const balance = balances.get(message.userId);
				if (!balance || new Money(balance.available).lt(initialMargin)) {
					await rejectOrder('Insufficient available balance');
					continue;
				}

				console.log('Sufficient balance');

				const incoming: OpenOrder = {
					userId: message.userId,
					originalOrderId: message.orderId,
					qty: new Money(message.qty).toFixed(),
					filledQty: '0',
					initialMargin: initialMargin.toFixed(),
				};

				// Reserve once, before matching. Makers already reserved their margin.
				balance.available = new Money(balance.available)
					.minus(initialMargin)
					.toFixed();

				balance.locked = new Money(balance.locked)
					.plus(initialMargin)
					.toFixed();

				console.log('Started orders matchmaking');

				const result = matchLimitOrder(
					orderbook,
					message.side,
					new Money(message.price).toFixed(),
					incoming,
				);

				console.log('Order status:', result.status);

				await publisher.xAdd('to-backend', '*', {
					loopbackId: message.loopbackId,
					status: 'accepted',
					orderId: message.orderId,
					initialMargin: initialMargin.toFixed(),
					result: JSON.stringify(result),
				});

				break;
			}

			case 'market': {
				console.log('Inside market order');

				if (
					message.type !== 'market' ||
					(message.side !== 'buy' && message.side !== 'sell') ||
					!positiveDecimalCheck(message.qty) ||
					!positiveDecimalCheck(message.leverage) ||
					new Money(message.leverage).lt(1) // check leverage < 1
				) {
					await rejectOrder(
						'Use a limit order with positive decimal strings and leverage of at least 1',
					);
					continue;
				}

				const balance = balances.get(message.userId);
				if (!balance || new Money(balance.available).lte(0)) {
					await rejectOrder('User balance not available');
					continue;
				}

				const incoming: OpenOrder = {
					userId: message.userId,
					originalOrderId: message.orderId,
					qty: new Money(message.qty).toFixed(),
					filledQty: '0',
					leverage: message.leverage,
				};

				console.log('Started orders matchmaking');

				const result: any = await matchMarketOrder(
					orderbook,
					message.side,
					incoming,
					balance,
					message.leverage,
				);

				if ('error' in result) {
					await rejectOrder(result.error);
					continue;
				}

				console.log('Order status:', result.status);

				if (
					!result ||
					typeof result.status !== 'string' ||
					typeof result.initialMargin !== 'string'
				) {
					await rejectOrder(
						'Engine failed to produce a valid market-order result',
					);
					continue;
				}

				await publisher.xAdd('to-backend', '*', {
					loopbackId: message.loopbackId,
					status: 'accepted',
					orderId: message.orderId,
					initialMargin: result.initialMargin,
					result: JSON.stringify(result),
				});
				break;
			}

			default: {
				await rejectOrder('Unsupported order type');
				break;
			}
		}
	}

	if (message.messageType == 'cancel_order') {
		const marketId = message.marketId;
		const orderId = message.orderId;
		const userId = message.userId;

		// find the orderbook from a specific market
		const orderbook = orderbooks.find((book) => book.marketId === marketId);
		if (!orderbook) {
			await rejectOrder('Market not found in engine');
			continue;
		}

		const balance = balances.get(message.userId);

		async function removeOrder(offers: Map<string, Bid>): Promise<boolean> {
			for (const [price, offer] of offers.entries()) {
				const offerIndex = offer.openOrders.findIndex(
					(order) =>
						order.originalOrderId === orderId && order.userId === userId,
				);
				if (offerIndex === -1) continue;

				const order = offer.openOrders[offerIndex]!;

				if (!balance) {
					console.error(
						'Cannot cancel order: balance missing for order owner',
						{ userId: order.userId, orderId: order.originalOrderId },
					);

					await rejectOrder(
						'Account state inconsistent; cancellation requires review',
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

		const orderFound =
			removeOrder(orderbook.bids) || removeOrder(orderbook.asks);

		if (!orderFound) {
			await rejectOrder('Order not found');
			continue;
		}

		await publisher.xAdd('to-backend', '*', {
			loopbackId: message.loopbackId,
			status: 'accepted',
		});
	}

	const entry = response[0]!.messages[0]!;
	await client.xAck('engine', 'engine', entry.id);
}
