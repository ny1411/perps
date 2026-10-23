import { createClient } from 'redis';
import type { ToEngine } from 'commons';

const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const publisher = await createClient().connect();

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
};

type Bid = {
	availableQty: string;
	openOrders: OpenOrder[];
};

type Ask = {};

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

		console.log('2222');
		if (balance) {
			balance.available = message.amount;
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
	}
	if (message.messageType == 'cancel_order') {
	}
}
