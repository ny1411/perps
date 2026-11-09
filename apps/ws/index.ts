import axios from 'axios';

type Orderbook = {
	bids: Record<string, string>;
	asks: Record<string, string>;
};

const orderbook: Orderbook = {
	bids: {},
	asks: {},
};

let orderbookInitialized = false;
const buffer: {
	updatedAsks: [[string, string]];
	updatedBids: [[string, string]];
	startOffset: string;
	endOffset: string;
}[] = [];

const URL = process.env.PUBLIC_BACKPACK_URL;
if (!URL) {
	throw new Error('PUBLIC_BACKPACK_URL is not defined');
}

function updateOrderbook(
	updatedAsks: [[string, string]],
	updatedBids: [[string, string]],
) {
	updatedAsks.forEach(([price, qty]) => {
		orderbook.asks[price] = qty;
	});

	updatedBids.forEach(([price, qty]) => {
		orderbook.bids[price] = qty;
	});
}

const ws = new WebSocket(URL);

ws.onmessage = (message) => {
	const parsedMessage = JSON.parse(message.data);
	const updatedBids = parsedMessage.data.b;
	const updatedAsks = parsedMessage.data.a;
	const startOffset = parsedMessage.data.U;
	const endOffset = parsedMessage.data.u;
	const timestamp = parsedMessage.data.T;

	if (!orderbookInitialized) {
		buffer.push({ updatedAsks, updatedBids, startOffset, endOffset });
	} else {
		updateOrderbook(updatedAsks, updatedBids);
	}
};

ws.onopen = async () => {
	const wsResponse = ws.send(
		JSON.stringify({
			method: 'SUBSCRIBE',
			params: ['depth.200ms. SOL_USDC'],
			id: 3,
		}),
	);
	console.log(wsResponse);

	const httpResponse = await axios(
		'https://api.backpack.exchange/api/v1/depth?symbol=SOL_USDC',
	);

	const { bids, asks, lastUpdated, timestamp } = httpResponse.data;

	orderbook.bids = bids;
	orderbook.asks = asks;
	orderbookInitialized = true;

	buffer.forEach((message) => {
		if (lastUpdated > message.endOffset) {
		} else {
			updateOrderbook(asks, bids);
		}
	});
};

setInterval(() => {
	console.log(orderbook);
}, 1000);
