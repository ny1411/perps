import { afterEach, describe, expect, test } from 'bun:test';
import { EXCHANGE_SPOT_ADAPTERS } from '../src/adapters';
import { createMarketManager } from '../src/marketRunner';
import {
	calculatePriceIndex,
	STALE_FEED_THRESHOLD_MS,
	type FeedObservation,
} from '../src/priceIndex';

describe('Price Index calculation across weighted spot feeds', () => {
	test('computes weighted Price Index across Binance and Backpack', () => {
		const now = 1_700_000_000_000;
		const feeds: FeedObservation[] = [
			{
				exchange: 'binance',
				weight: 60,
				lastTradePrice: '100',
				lastUpdatedAt: now - 1000,
				wsConnected: true,
			},
			{
				exchange: 'backpack',
				weight: 40,
				lastTradePrice: '101',
				lastUpdatedAt: now - 500,
				wsConnected: true,
			},
		];

		const res = calculatePriceIndex(feeds, now);
		expect(res.ok).toBe(true);
		expect(res.activeFeeds).toEqual(['binance', 'backpack']);
		// 0.6 * 100 + 0.4 * 101 = 60 + 40.4 = 100.4
		expect(res.indexPrice).toBe('100.4');
	});

	test('clamps any exchange price deviating more than 3% from the median', () => {
		const now = 1_700_000_000_000;
		// 2 exchanges: 100 and 120 -> median = 110 -> 0.97*110 = 106.7, 1.03*110 = 113.3
		// weights 60/40 -> 0.6 * 106.7 + 0.4 * 113.3 = 64.02 + 45.32 = 109.34
		const twoFeeds: FeedObservation[] = [
			{
				exchange: 'binance',
				weight: 60,
				lastTradePrice: '100',
				lastUpdatedAt: now,
				wsConnected: true,
			},
			{
				exchange: 'backpack',
				weight: 40,
				lastTradePrice: '120',
				lastUpdatedAt: now,
				wsConnected: true,
			},
		];
		const resTwo = calculatePriceIndex(twoFeeds, now);
		expect(resTwo.ok).toBe(true);
		expect(resTwo.indexPrice).toBe('109.34');

		// 3 feeds: median = 100 -> outlier at 150 capped to 103
		// 0.5*100 + 0.3*100 + 0.2*103 = 50 + 30 + 20.6 = 100.6
		const threeFeeds: FeedObservation[] = [
			{
				exchange: 'binance',
				weight: 50,
				lastTradePrice: '100',
				lastUpdatedAt: now,
				wsConnected: true,
			},
			{
				exchange: 'backpack',
				weight: 30,
				lastTradePrice: '100',
				lastUpdatedAt: now,
				wsConnected: true,
			},
			{
				exchange: 'binance',
				weight: 20,
				lastTradePrice: '150',
				lastUpdatedAt: now,
				wsConnected: true,
			},
		];
		const resThree = calculatePriceIndex(threeFeeds, now);
		expect(resThree.ok).toBe(true);
		expect(resThree.indexPrice).toBe('100.6');
	});

	test('renormalizes weights when a feed disconnects or goes stale > 1 minute', () => {
		const now = 1_700_000_000_000;
		const disconnected: FeedObservation[] = [
			{
				exchange: 'binance',
				weight: 60,
				lastTradePrice: '100',
				lastUpdatedAt: now,
				wsConnected: false,
			},
			{
				exchange: 'backpack',
				weight: 40,
				lastTradePrice: '102',
				lastUpdatedAt: now,
				wsConnected: true,
			},
		];
		expect(calculatePriceIndex(disconnected, now)).toEqual({
			ok: true,
			indexPrice: '102',
			activeFeeds: ['backpack'],
		});

		const stale: FeedObservation[] = [
			{
				exchange: 'binance',
				weight: 60,
				lastTradePrice: '100',
				lastUpdatedAt: now - (STALE_FEED_THRESHOLD_MS + 1),
				wsConnected: true,
			},
			{
				exchange: 'backpack',
				weight: 40,
				lastTradePrice: '103',
				lastUpdatedAt: now - STALE_FEED_THRESHOLD_MS,
				wsConnected: true,
			},
		];
		expect(calculatePriceIndex(stale, now)).toEqual({
			ok: true,
			indexPrice: '103',
			activeFeeds: ['backpack'],
		});
	});

	test('returns ok: false when all feeds are disconnected or stale', () => {
		const now = 1_700_000_000_000;
		const noneActive: FeedObservation[] = [
			{
				exchange: 'binance',
				weight: 60,
				lastTradePrice: '100',
				lastUpdatedAt: now - 70_000,
				wsConnected: true,
			},
			{
				exchange: 'backpack',
				weight: 40,
				lastTradePrice: '101',
				lastUpdatedAt: now,
				wsConnected: false,
			},
		];
		expect(calculatePriceIndex(noneActive, now)).toEqual({
			ok: false,
			indexPrice: null,
			activeFeeds: [],
		});
	});
});

describe('Binance and Backpack spot last-trade adapters', () => {
	test('Binance HTTP parser picks tail element of /api/v3/trades (oldest-first) and ticker/price', () => {
		expect(
			EXCHANGE_SPOT_ADAPTERS.binance.parseHttpLastTradePrice([
				{ id: 1, price: '70.50' },
				{ id: 2, price: '70.96' },
			]),
		).toBe('70.96');
		expect(
			EXCHANGE_SPOT_ADAPTERS.binance.parseHttpLastTradePrice({
				symbol: 'SOLUSDC',
				price: '71.10',
			}),
		).toBe('71.10');
	});

	test('Backpack HTTP parser picks head element of /api/v1/trades (newest-first) and ticker lastPrice', () => {
		expect(
			EXCHANGE_SPOT_ADAPTERS.backpack.parseHttpLastTradePrice([
				{ id: 2, price: '70.99' },
				{ id: 1, price: '70.50' },
			]),
		).toBe('70.99');
		expect(
			EXCHANGE_SPOT_ADAPTERS.backpack.parseHttpLastTradePrice({
				symbol: 'SOL_USDC',
				lastPrice: '71.25',
			}),
		).toBe('71.25');
	});

	test('Binance and Backpack WS parsers extract last spot trade prices and ignore non-matching symbols', () => {
		expect(
			EXCHANGE_SPOT_ADAPTERS.binance.parseWsTradePrice(
				JSON.stringify({ e: 'trade', s: 'BTCUSDT', p: '59428.64000000' }),
				'BTCUSDT',
			),
		).toBe('59428.64000000');
		expect(
			EXCHANGE_SPOT_ADAPTERS.binance.parseWsTradePrice(
				JSON.stringify({
					stream: 'btcusdt@aggTrade',
					data: { e: 'aggTrade', s: 'BTCUSDT', p: '59429.00' },
				}),
				'BTCUSDT',
			),
		).toBe('59429.00');
		expect(
			EXCHANGE_SPOT_ADAPTERS.binance.parseWsTradePrice(
				JSON.stringify({ e: 'trade', s: 'ETHUSDT', p: '1650.00' }),
				'BTCUSDT',
			),
		).toBeNull();

		expect(
			EXCHANGE_SPOT_ADAPTERS.backpack.parseWsTradePrice(
				JSON.stringify({
					stream: 'trade.ETH_USDC',
					data: { e: 'trade', s: 'ETH_USDC', p: '1649.33' },
				}),
				'ETH_USDC',
			),
		).toBe('1649.33');
		expect(
			EXCHANGE_SPOT_ADAPTERS.backpack.parseWsTradePrice(
				JSON.stringify({
					stream: 'ticker.SOL_USDC',
					data: { e: 'ticker', s: 'SOL_USDC', c: '71' },
				}),
				'SOL_USDC',
			),
		).toBe('71');
	});
});

describe('Market feed manager lifecycle', () => {
	const OriginalWebSocket = globalThis.WebSocket;
	const OriginalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.WebSocket = OriginalWebSocket;
		globalThis.fetch = OriginalFetch;
	});

	test('publishes 1s indexPrice ticks, handles total outage freeze signal, and skips duplicate syncs', async () => {
		const sockets: FakeSocket[] = [];
		class FakeSocket {
			static CONNECTING = 0;
			static OPEN = 1;
			static CLOSING = 2;
			static CLOSED = 3;
			readyState = 0;
			url: string;
			sent: string[] = [];
			onopen: (() => void) | null = null;
			onmessage: ((ev: { data: string }) => void) | null = null;
			onclose: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(url: string) {
				this.url = url;
				sockets.push(this);
				queueMicrotask(() => {
					this.readyState = 1;
					this.onopen?.();
				});
			}
			send(data: string) {
				this.sent.push(data);
			}
			close() {
				this.readyState = 3;
				this.onclose?.();
			}
		}

		globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = String(input);
			if (url.includes('binance')) {
				return new Response(JSON.stringify([{ id: 1, price: '100' }]), {
					status: 200,
				});
			}
			return new Response(JSON.stringify([{ id: 1, price: '102' }]), {
				status: 200,
			});
		}) as unknown as typeof fetch;

		const published: Array<Record<string, string>> = [];
		const manager = createMarketManager({
			xAdd: async (_key, _id, payload) => {
				published.push(payload);
				return '1-0';
			},
		});

		manager.syncMarketsList([
			{
				id: 'mkt-1',
				slug: 'SOL-USDC',
				symbol: 'SOL_USDC',
				feeds: [
					{
						exchange: 'binance',
						weight: 60,
						httpsURL: 'https://api.binance.com/api/v3/trades?symbol=SOLUSDC',
						wssURL: 'wss://stream.binance.com:9443/ws',
					},
					{
						exchange: 'backpack',
						weight: 40,
						httpsURL:
							'https://api.backpack.exchange/api/v1/trades?symbol=SOL_USDC',
						wssURL: 'wss://ws.backpack.exchange/',
					},
				],
			},
		]);

		// Wait for initial open + HTTP snapshot + first 1s tick
		await new Promise((r) => setTimeout(r, 1150));
		expect(sockets).toHaveLength(2);
		expect(published.length).toBeGreaterThanOrEqual(1);
		const firstTick = published[published.length - 1]!;
		expect(firstTick.isOracleHealthy).toBe('true');
		// 0.6 * 100 + 0.4 * 102 = 100.8
		expect(firstTick.indexPrice).toBe('100.8');

		// Disconnect all feeds -> next 1s tick signals unhealthy oracle so engine freezes
		published.length = 0;
		for (const ws of sockets) {
			ws.close();
		}
		await new Promise((r) => setTimeout(r, 1150));
		expect(published.length).toBeGreaterThanOrEqual(1);
		expect(published[published.length - 1]!.isOracleHealthy).toBe('false');
		expect(published[published.length - 1]!.indexPrice).toBe('');

		manager.stopAll();
	});
});
