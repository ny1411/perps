import { beforeEach, describe, expect, test } from 'bun:test';
import {
	deserializeEngineMessage,
	serializeEngineMessage,
	type MarketFeedConfig,
} from 'commons';
import { getMarketPriceBound } from '../src/domain/matching/marginPlanning';
import { matchMarketOrder } from '../src/domain/matching/marketMatching';
import type { Orderbook } from '../src/domain/order.types';
import { balances, orderbooks, positions } from '../src/domain/orderbook';
import { getUserOpenPositions } from '../src/domain/positions';
import {
	applyMarketIndexUpdate,
	getEngineFreezeReason,
	resolveEffectiveMarkPrice,
} from '../src/domain/pricing/markPrice';
import { Money } from '../src/utils/money';

function createBook(overrides: Partial<Orderbook> = {}): Orderbook {
	return {
		bids: new Map(),
		asks: new Map(),
		lastTradedPrice: -1,
		markPrice: null,
		indexPrice: null,
		isOracleHealthy: false,
		lastIndexUpdatedAt: null,
		lastLiveReceiptMs: null,
		fundingRate: '0',
		fundingPeriodHours: 1,
		biasSamples: [],
		marketId: 'mkt-1',
		symbol: 'BTC_USDC',
		...overrides,
	};
}

function addTopQuote(book: Orderbook, bidPrice: string | null, askPrice: string | null) {
	book.bids.clear();
	book.asks.clear();
	if (bidPrice) {
		book.bids.set(bidPrice, {
			availableQty: '1',
			openOrders: [
				{
					userId: 'maker-b',
					originalOrderId: 'ob-1',
					qty: '1',
					filledQty: '0',
					leverage: '10',
				},
			],
		});
	}
	if (askPrice) {
		book.asks.set(askPrice, {
			availableQty: '1',
			openOrders: [
				{
					userId: 'maker-a',
					originalOrderId: 'oa-1',
					qty: '1',
					filledQty: '0',
					leverage: '10',
				},
			],
		});
	}
}

describe('Mark price domain calculation and edge cases', () => {
	beforeEach(() => {
		orderbooks.length = 0;
		balances.clear();
		positions.clear();
	});

	test('cold-start: default fundingRate=0, no trades, and missing bid1/ask1 sets markPrice = indexPrice', () => {
		const book = createBook();
		const res = applyMarketIndexUpdate(book, '60000', '2026-11-30T12:00:00.000Z');

		expect(res.price1.toFixed()).toBe('60000');
		expect(res.price2.toFixed()).toBe('60000');
		expect(res.contractPrice.toFixed()).toBe('60000');
		expect(res.markPrice.toFixed()).toBe('60000');
		expect(book.markPrice).toBe('60000');
		expect(book.indexPrice).toBe('60000');
		expect(book.isOracleHealthy).toBe(true);
	});

	test('Price 1 applies fundingRate and timeUntilNextFunding / fundingPeriod in hours', () => {
		const book = createBook({ fundingRate: '0.001', fundingPeriodHours: 1 });
		// 30 minutes past the hour -> 0.5 hours until next 1h funding boundary
		const res = applyMarketIndexUpdate(book, '100', '2026-11-30T12:30:00.000Z');
		// 100 * (1 + 0.001 * (0.5 / 1)) = 100.05
		expect(res.price1.toFixed()).toBe('100.05');
	});

	test('Price 2 divides sum of bias by 30 even when sample count < 30 and rolls 30-point window', () => {
		const book = createBook();
		addTopQuote(book, '102', '104'); // mid = 103, PI = 100 -> bias = +3

		const first = applyMarketIndexUpdate(book, '100', '2026-11-30T12:00:01.000Z');
		expect(book.biasSamples).toEqual(['3']);
		// Price 2 = 100 + (3 / 30) = 100.1
		expect(first.price2.toFixed()).toBe('100.1');

		// Fill up to 30 samples of bias +3 -> MA = (30 * 3) / 30 = +3 -> Price 2 = 103
		for (let i = 2; i <= 30; i++) {
			applyMarketIndexUpdate(
				book,
				'100',
				`2026-11-30T12:00:${String(i).padStart(2, '0')}.000Z`,
			);
		}
		expect(book.biasSamples).toHaveLength(30);

		// 31st sample has bias +33 (mid=133, PI=100), evicting one +3 -> sum = 29*3 + 33 = 120, MA = 120/30 = 4
		addTopQuote(book, '132', '134');
		const thirtyFirst = applyMarketIndexUpdate(
			book,
			'100',
			'2026-11-30T12:00:31.000Z',
		);
		expect(book.biasSamples).toHaveLength(30);
		expect(thirtyFirst.price2.toFixed()).toBe('104');
	});

	test('if bid1 or ask1 is missing, Price 2 falls back to Price Index and decays bias', () => {
		const book = createBook();
		addTopQuote(book, '129', '131'); // mid=130, bias=+30
		applyMarketIndexUpdate(book, '100', '2026-11-30T12:00:01.000Z');
		expect(book.biasSamples).toEqual(['30']);

		// Remove asks (one-sided book)
		addTopQuote(book, '129', null);
		const missingAsk = applyMarketIndexUpdate(
			book,
			'100',
			'2026-11-30T12:00:02.000Z',
		);
		expect(missingAsk.price2.toFixed()).toBe('100');
		expect(book.biasSamples).toEqual(['30', '0']);
	});

	test('Mark Price picks median: if price 1 < price 2 < contract price, price 2 is selected', () => {
		const book = createBook({
			fundingRate: '0',
			lastTradedPrice: 120, // contract price = 120
		});
		addTopQuote(book, '129', '131'); // mid=130, PI=100 -> bias=+30 -> price2 = 100 + 30/30 = 101

		const res = applyMarketIndexUpdate(book, '100', '2026-11-30T12:00:00.000Z');
		// price1 (100) < price2 (101) < contractPrice (120) -> markPrice = price2 (101)
		expect(res.price1.toFixed()).toBe('100');
		expect(res.price2.toFixed()).toBe('101');
		expect(res.contractPrice.toFixed()).toBe('120');
		expect(res.markPrice.toFixed()).toBe('101');
		expect(book.markPrice).toBe('101');
	});

	test('resolveEffectiveMarkPrice and getMarketPriceBound reject unseeded/unhealthy books and fall back to indexPrice only when markPrice is null', async () => {
		const book = createBook();
		addTopQuote(book, '100', '102');

		// Even with resting bids and asks, unseeded markPrice/indexPrice must NOT produce a bound
		expect(resolveEffectiveMarkPrice(book)).toBeNull();
		expect(getMarketPriceBound(book, 'buy')).toBeNull();

		// If markPrice is null while indexPrice is healthy, mark price = index price
		book.indexPrice = '200';
		book.isOracleHealthy = true;
		expect(resolveEffectiveMarkPrice(book)?.toFixed()).toBe('200');
		expect(getMarketPriceBound(book, 'buy')?.toFixed()).toBe('205');
		expect(getMarketPriceBound(book, 'sell')?.toFixed()).toBe('195');

		// Unhealthy oracle blocks market order execution even if old markPrice exists
		book.markPrice = '200';
		book.isOracleHealthy = false;
		expect(getMarketPriceBound(book, 'buy')).toBeNull();
		const res = await matchMarketOrder(
			book,
			'buy',
			{
				userId: 'taker-1',
				originalOrderId: 'ord-1',
				qty: '1',
				filledQty: '0',
				leverage: '10',
			},
			{ available: '1000', locked: '0' },
			'10',
			'ioc',
		);
		expect(res.filledQty).toBe('0');
	});

	test('toEnginePosition falls back to indexPrice when markPrice is null', () => {
		const book = createBook({
			markPrice: null,
			indexPrice: '150',
			lastTradedPrice: 120,
			isOracleHealthy: true,
		});
		orderbooks.push(book);
		positions.set('u1:mkt-1', {
			userId: 'u1',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			side: 'long',
			qty: '2',
			entryPrice: '100',
			margin: '20',
			leverage: '10',
			realizedPnl: '0',
		});

		const open = getUserOpenPositions('u1');
		expect(open[0]!.markPrice).toBe('150');
		expect(open[0]!.unrealizedPnl).toBe('100');
	});

	test('getEngineFreezeReason freezes globally if any market lacks an active fresh feed', () => {
		const healthy = createBook({ marketId: 'mkt-1', symbol: 'BTC_USDC' });
		const t0 = Date.parse('2026-11-30T12:00:00.000Z');
		applyMarketIndexUpdate(healthy, '60000', '2026-11-30T12:00:00.000Z', {
			nowMs: t0,
		});
		orderbooks.push(healthy);

		expect(getEngineFreezeReason({ nowMs: t0 + 10_000 })).toBeNull();

		// Adding a second unseeded market freezes the entire engine globally
		const unseeded = createBook({ marketId: 'mkt-2', symbol: 'SOL_USDC' });
		orderbooks.push(unseeded);
		expect(getEngineFreezeReason({ nowMs: t0 + 10_000 })).toContain('SOL_USDC');

		// Seeding second market unfreezes
		applyMarketIndexUpdate(unseeded, '150', '2026-11-30T12:00:00.000Z', {
			nowMs: t0 + 10_000,
		});
		expect(getEngineFreezeReason({ nowMs: t0 + 10_000 })).toBeNull();

		// Going stale > 60s on first market freezes globally
		expect(getEngineFreezeReason({ nowMs: t0 + 61_000 })).toContain('BTC_USDC');
		// Replay ignores wall-clock staleness
		expect(
			getEngineFreezeReason({ isReplay: true, nowMs: t0 + 120_000 }),
		).toBeNull();
	});

	test('serializeEngineMessage / deserializeEngineMessage round-trips create_market feeds and market_update', () => {
		const feeds: MarketFeedConfig[] = [
			{
				exchange: 'binance',
				weight: 60,
				httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
				wssURL: 'wss://stream.binance.com:9443/ws',
			},
			{
				exchange: 'backpack',
				weight: 40,
				httpsURL: 'https://api.backpack.exchange/api/v1/trades?symbol=BTC_USDC',
				wssURL: 'wss://ws.backpack.exchange/',
			},
		];

		const wireMarket = serializeEngineMessage({
			loopbackId: 'lb-1',
			messageType: 'create_market',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			feeds,
		});
		expect(typeof wireMarket.feeds).toBe('string');
		const decodedMarket = deserializeEngineMessage(wireMarket);
		expect(decodedMarket).toEqual({
			loopbackId: 'lb-1',
			messageType: 'create_market',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			feeds,
		});

		const wireUpdate = serializeEngineMessage({
			loopbackId: '',
			messageType: 'market_update',
			marketId: 'mkt-1',
			indexPrice: '60000',
			updatedAt: '2026-11-30T12:00:00.000Z',
			isOracleHealthy: true,
			activeFeedCount: 2,
		});
		expect(wireUpdate.isOracleHealthy).toBe('true');
		expect(wireUpdate.activeFeedCount).toBe('2');
		const decodedUpdate = deserializeEngineMessage(wireUpdate);
		expect(decodedUpdate).toEqual({
			loopbackId: '',
			messageType: 'market_update',
			marketId: 'mkt-1',
			indexPrice: '60000',
			updatedAt: '2026-11-30T12:00:00.000Z',
			isOracleHealthy: true,
			activeFeedCount: 2,
		});
	});
});
