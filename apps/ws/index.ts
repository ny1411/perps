import { prisma } from 'db';
import { createClient } from 'redis';

type PriceLevel = [string, string];

type MarketConfig = {
	id: string;
	slug: string;
	symbol: string;
	wssURL: string;
	httpsURL: string;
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

const clients = new Map<string, WebSocket>();
const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

const publisher = await createClient()
	.on('error', (error) => console.error('Market data Redis error:', error))
	.connect();

function getSymbol(market: MarketConfig) {
	return new URLSearchParams(new URL(market.httpsURL).search).get('symbol');
}

function isPriceLevelList(value: unknown): PriceLevel[] | undefined {
	if (!Array.isArray(value)) return;

	if (
		!value.every(
			(level) =>
				Array.isArray(level) &&
				level.length === 2 &&
				typeof level[0] === 'string' &&
				typeof level[1] === 'string',
		)
	) {
		return;
	}

	return value as PriceLevel[];
}

function getBestPrice(
	levels: Map<string, string>,
	high: boolean,
): number | undefined {
	let result: number | undefined;
	for (const price of levels) {
		const p = Number(price);

		if (
			Number.isFinite(p) &&
			(result === undefined || (high ? p > result : p < result))
		)
			result = p;
	}
	return result;
}

async function startMarket(market: MarketConfig) {
	if (clients.has(market.id)) return;
	const symbol = getSymbol(market);

	const ws = new WebSocket(market.wssURL);
	clients.set(market.id, ws);

	let startedSnapshot = false;

	const bidBook = new Map<string, string>();
	const askBook = new Map<string, string>();

	const initializeFromSnapshot = async () => {
		if (startedSnapshot || ws.readyState !== WebSocket.OPEN) return;
		startedSnapshot = true;

		try {
			const response = await fetch(market.httpsURL);
			if (!response.ok)
				throw new Error(`Depth snapshot failed: ${response.status}`);

			const snapshot = (await response.json()) as {
				bids?: unknown;
				asks?: unknown;
			};

			const bids = isPriceLevelList(snapshot.bids);
			const asks = isPriceLevelList(snapshot.asks);
			if (!bids || !asks)
				throw new Error('Depth snapshot did not include bids and asks');

			bids.forEach((bid) => bidBook.set(bid[0], bid[1]));
			asks.forEach((ask) => askBook.set(ask[0], ask[1]));

			// for (const [price, qty] of bids) bidBook.set(price, qty);
			// for (const [price, qty] of asks) askBook.set(price, qty);
		} catch (e) {
			console.error(`Snapshot failed for ${market.slug}:`, e);
			ws.close();
		}
	};

	ws.onopen = () => {
		ws.send(
			JSON.stringify({
				method: 'SUBSCRIBE',
				params: [`depth.200ms.${symbol}`],
				id: market.id,
			}),
		);
		void initializeFromSnapshot();
	};

	ws.onmessage = async (event) => {
		try {
			const payload = JSON.parse(String(event.data)) as DepthUpdate;

			const data = payload.data;
			if (
				!data ||
				(payload.stream && payload.stream !== `depth.200ms.${symbol}`)
			)
				return;
			if (data.s && data.s !== symbol) return;

			const nextBids = isPriceLevelList(data.b);
			const nextAsks = isPriceLevelList(data.a);
			if (!nextBids || !nextAsks) return;

			nextBids.forEach((bid) => bidBook.set(bid[0], bid[1]));
			nextAsks.forEach((ask) => askBook.set(ask[0], ask[1]));

			// for (const [price, qty] of nextBids) bidBook.set(price, qty);
			// for (const [price, qty] of nextAsks) askBook.set(price, qty);

			const bid = getBestPrice(bidBook, true);
			const ask = getBestPrice(askBook, false);
			if (bid === undefined || ask === undefined || ask < bid) return;

			const markPrice = String((bid + ask) / 2);
			const update = {
				messageType: 'market_update' as const,
				marketId: market.id,
				markPrice,
                loopbackId: '',
				updatedAt: new Date().toISOString(),
			};

			await publisher.xAdd('engine', '*', update);
		} catch (error) {
			console.error(`Invalid market data update for ${market.slug}:`, error);
		}
	};

	ws.onclose = () => {
		clients.delete(market.id);
		if (!reconnectTimers.has(market.id)) {
			const timer = setTimeout(() => {
				reconnectTimers.delete(market.id);
				void startMarket(market).catch((error) =>
					console.error(`Reconnect failed for ${market.slug}:`, error),
				);
			}, 1000);
			reconnectTimers.set(market.id, timer);
		}
	};

	ws.onerror = () => ws.close();
}

async function syncMarkets() {
	const markets = await prisma.market.findMany({
		select: {
			id: true,
			slug: true,
			symbol: true,
			wssURL: true,
			httpsURL: true,
		},
	});

	for (const market of markets) {
		if (!clients.has(market.id)) {
			void startMarket(market).catch((e) =>
				console.error(`Feed startup failed for ${market.slug}:`, e),
			);
		}
	}
}

await syncMarkets();
setInterval(() => void syncMarkets().catch(console.error), 10_000);
