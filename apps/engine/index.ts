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
	initialMargin: string;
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

const orderbooks: Orderbook[] = [];
const balances: Map<string, { available: string; locked: string }> = new Map();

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
	console.log('1111');

	if (!response) {
		console.log('Nothing found');
		continue;
	}

	const message: {
		loopbackId: string;
	} & ToEngine = response[0]!.messages[0].message;

	if (message.messageType == 'create_market') {
		orderbooks.push({
			bids: new Map(),
			asks: new Map(),
			lastTradedPrice: -1,
			marketId: message.marketId,
		});

		await publisher.xAdd('to-backend', '*', {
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
		});
	}
	console.log('3333');

	if (message.messageType == 'create_order') {
		const rejectOrder = (reason: string) =>
			publisher.xAdd('to-backend', '*', {
				loopbackId: message.loopbackId,
				status: 'rejected',
				message: reason,
			});

		const positiveDecimalCheck = (value: unknown): value is string =>
			typeof value === 'string' &&
			/^\d+(\.\d+)?$/.test(value) &&
			new Money(value).gt(0);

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

		// find the orderbook from a specific market
		const orderbook = orderbooks.find(
			(book) => book.marketId === message.marketId,
		);
		if (!orderbook) {
			await rejectOrder('Market not found in engine');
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

		// 'buy' sets bids, 'sell' sets asks
		const levels: Map<string, Bid> =
			message.side === 'buy' ? orderbook.bids : orderbook.asks;

		// add later
		// const oppositeLevels = message.side === 'sell' ? orderbook.bids : orderbook.asks;

		const price = new Money(message.price).toFixed();

		// if price exist in levels, get it; or else initialize them
		const level: Bid = levels.get(price) ?? {
			availableQty: '0',
			openOrders: [],
		};
		level.availableQty = new Money(level.availableQty)
			.plus(message.qty)
			.toFixed();
		level.openOrders.push({
			userId: message.userId,
			originalOrderId: message.orderId,
			qty: message.qty,
			filledQty: '0',
			initialMargin: initialMargin.toFixed(),
		});
		levels.set(price, level);

		// update balances
		balance.available = new Money(balance.available)
			.minus(initialMargin)
			.toFixed();
		balance.locked = new Money(balance.locked).plus(initialMargin).toFixed();

		await publisher.xAdd('to-backend', '*', {
			loopbackId: message.loopbackId,
			status: 'accepted',
			orderId: message.orderId,
			initialMargin: initialMargin.toFixed(),
		});
	}
	if (message.messageType == 'cancel_order') {
	}
}
