import axios from 'axios';

type PriceLevel = [price: string, quantity: string];

type DepthSnapshot = {
	asks: PriceLevel[];
	bids: PriceLevel[];
	lastUpdateId: string;
	timestamp: number;
};

type DepthUpdate = {
	stream: string;
	data: {
		e: 'depth';
		s: string;
		a: PriceLevel[];
		b: PriceLevel[];
		U: number;
		u: number;
		E: number;
		T: number;
	};
};

type Orderbook = {
	asks: Map<string, string>;
	bids: Map<string, string>;
	lastUpdateId: number;
};

type BufferedDepthUpdate = {
	asks: PriceLevel[];
	bids: PriceLevel[];
	firstUpdateId: number;
	lastUpdateId: number;
};

const orderbook: Orderbook = {
	asks: new Map(),
	bids: new Map(),
	lastUpdateId: 0,
};
const buffer: BufferedDepthUpdate[] = [];
let orderbookInitialized = false;

const WS_PARAMS = 'depth.200ms.SOL_USDC';
const URL = process.env.PUBLIC_BACKPACK_URL;
if (!URL) {
	throw new Error('PUBLIC_BACKPACK_URL is not defined');
}

function updateOrderbook(
	updatedAsks: [string, string][],
	updatedBids: [string, string][],
) {
	updatedAsks.forEach(([price, qty]) => {
		orderbook.asks.set(price, qty);
	});

	updatedBids.forEach(([price, qty]) => {
		orderbook.bids.set(price, qty);
	});
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isPriceLevelList(value: unknown): value is PriceLevel[] {
	return (
		Array.isArray(value) &&
		value.every(
			(level) =>
				Array.isArray(level) &&
				level.length === 2 &&
				typeof level[0] === 'string' &&
				typeof level[1] === 'string',
		)
	);
}

const ws = new WebSocket(URL);

ws.onmessage = (message) => {
	const parsedMessage: DepthUpdate = JSON.parse(message.data);
	if (!isRecord(parsedMessage)) {
		throw new Error('Invalid message');
	}

	const type = parsedMessage.data.e;
	const stream = parsedMessage.stream;
	if (
		!type ||
		typeof type !== 'string' ||
		type !== 'depth' ||
		!stream ||
		typeof stream !== 'string' ||
		stream !== WS_PARAMS
	) {
		throw new Error('Incorrect web socket subscribed');
	}

	const updatedBids = parsedMessage.data.b;
	const updatedAsks = parsedMessage.data.a;
	const startOffset = parsedMessage.data.U;
	const endOffset = parsedMessage.data.u;
	const timestamp = parsedMessage.data.T;

	if (
		!updatedAsks ||
		!isPriceLevelList(updatedAsks) ||
		!updatedBids ||
		!isPriceLevelList(updatedBids) ||
		!startOffset ||
		!endOffset ||
		!timestamp ||
		typeof (timestamp && startOffset && endOffset) !== 'number'
	) {
		throw new Error('Invalid details found');
	}

	if (!orderbookInitialized) {
		buffer.push({
			asks: updatedAsks,
			bids: updatedBids,
			firstUpdateId: startOffset,
			lastUpdateId: endOffset,
		});
	} else {
		updateOrderbook(updatedAsks, updatedBids);
	}
};

ws.onopen = async () => {
	const wsResponse = ws.send(
		JSON.stringify({
			method: 'SUBSCRIBE',
			params: [WS_PARAMS],
			id: 3,
		}),
	);
	console.log(wsResponse);

	const httpResponse = await axios(
		'https://api.backpack.exchange/api/v1/depth?symbol=SOL_USDC',
	);
	if (!httpResponse) {
		throw new Error('Invalid HTTP Response');
	}

	const depthData: DepthSnapshot = httpResponse.data;

	const { bids, asks, lastUpdateId, timestamp } = depthData;
	if (
		!isPriceLevelList(bids) ||
		!isPriceLevelList(asks) ||
		!lastUpdateId ||
		typeof lastUpdateId !== 'string' ||
		!timestamp ||
		typeof timestamp !== 'number'
	) {
		throw new Error('Incorrect response data found');
	}

	bids.forEach((bid) => {
		orderbook.bids.set(bid[0], bid[1]);
	});
	asks.forEach((ask) => {
		orderbook.asks.set(ask[0], ask[1]);
	});

	orderbookInitialized = true;

	buffer.forEach((message) => {
		if (Number(lastUpdateId) > message.lastUpdateId) {
		} else {
			updateOrderbook(message.asks, message.bids);
		}
	});
};

setInterval(() => {
	const bestBid = [...orderbook.bids.entries()].sort(
		(a, b) => Number(b[0]) - Number(a[0]),
	)[0];
	const bestAsk = [...orderbook.asks.entries()].sort(
		(a, b) => Number(a[0]) - Number(b[0]),
	)[0];

	console.log(bestBid);
	console.log(bestAsk);
	// console.log(orderbook);

	console.log('\n');
}, 500);
