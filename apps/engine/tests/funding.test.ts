import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { handleCreateMarket } from '../src/application/commands/createMarket';
import { handleCreateOrder } from '../src/application/commands/createOrder';
import { handleMarketUpdate } from '../src/application/commands/marketUpdate';
import { handleOnramp } from '../src/application/commands/onramp';
import type { Orderbook } from '../src/domain/order.types';
import {
	balances,
	fillsByMarket,
	getPositionKey,
	orderbooks,
	positions,
} from '../src/domain/orderbook';
import {
	DEFAULT_IMPACT_MARGIN_NOTIONAL,
	DEFAULT_MAX_LEVERAGE,
	calculateImpactPrices,
	calculatePremiumIndex,
	computeFundingRateFromAvgPremium,
	settleMarketFunding,
} from '../src/domain/pricing/funding';
import { applyMarketIndexUpdate } from '../src/domain/pricing/markPrice';
import {
	resetFundingRiskHandlers,
	setFundingRiskHandlers,
	type InsuranceFundCoverageRequest,
	type LiquidationRequest,
} from '../src/domain/risk/fundingHooks';
import { Money } from '../src/utils/money';

function createTestBook(overrides: Partial<Orderbook> = {}): Orderbook {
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
		maxLeverage: DEFAULT_MAX_LEVERAGE,
		impactMarginNotional: DEFAULT_IMPACT_MARGIN_NOTIONAL,
		lastFundingPeriodIndex: null,
		lastFundingSettledAt: null,
		nextFundingTimeMs: null,
		premiumIndexSum: '0',
		premiumWeightedSum: '0',
		premiumSampleCount: 0,
		biasSamples: [],
		marketId: 'mkt-funding',
		symbol: 'BTC_USDC',
		...overrides,
	};
}

function addBookLevel(
	sideMap: Orderbook['bids'],
	price: string,
	qty: string,
	userId = 'mm-1',
) {
	sideMap.set(price, {
		availableQty: qty,
		openOrders: [
			{
				userId,
				originalOrderId: `ord-${price}`,
				qty,
				filledQty: '0',
				leverage: '10',
			},
		],
	});
}

describe('Funding rate calculation and hourly settlement', () => {
	beforeEach(() => {
		orderbooks.length = 0;
		balances.clear();
		positions.clear();
		fillsByMarket.clear();
		resetFundingRiskHandlers();
	});

	afterEach(() => {
		resetFundingRiskHandlers();
	});

	test('calculates impact bid and ask VWAP up to $2,000 IMN and falls back to indexPrice when depth < $2,000', () => {
		const book = createTestBook();
		const indexPrice = new Money('100');

		// Empty book (new market) falls back both sides to indexPrice
		const emptyImpact = calculateImpactPrices(book, indexPrice);
		expect(emptyImpact.impactBidPrice.toFixed()).toBe('100');
		expect(emptyImpact.impactAskPrice.toFixed()).toBe('100');
		expect(
			calculatePremiumIndex(
				indexPrice,
				emptyImpact.impactBidPrice,
				emptyImpact.impactAskPrice,
			).toFixed(),
		).toBe('0');

		// Bids: 10 @ 105 ($1,050) + 20 @ 100 ($2,000 total, needs $950 = 9.5 qty @ 100)
		// Total value = $2,000, total qty = 10 + 9.5 = 19.5 -> impactBid = 2000 / 19.5
		addBookLevel(book.bids, '105', '10');
		addBookLevel(book.bids, '100', '20');

		// Asks: only 5 @ 102 ($510 < $2,000) -> insufficient depth falls back to indexPrice (100)
		addBookLevel(book.asks, '102', '5');

		const partialImpact = calculateImpactPrices(book, indexPrice);
		expect(partialImpact.impactBidPrice.toFixed(10)).toBe(
			new Money('2000').div('19.5').toFixed(10),
		);
		expect(partialImpact.impactAskPrice.toFixed()).toBe('100');

		// Add deeper asks: 10 @ 98 ($980) + 20 @ 99 ($1,980, needs $1,020 = 1020/99 qty @ 99)
		book.asks.clear();
		addBookLevel(book.asks, '98', '10');
		addBookLevel(book.asks, '99', '20');
		const fullImpact = calculateImpactPrices(book, indexPrice);
		const expectedAskQty = new Money('10').plus(new Money('1020').div('99'));
		expect(fullImpact.impactAskPrice.toFixed(10)).toBe(
			new Money('2000').div(expectedAskQty).toFixed(10),
		);
	});

	test('computes dimensionless premium index and applies 8h dampener + ±0.75% clamp before ÷ 8', () => {
		const indexPrice = new Money('100000');

		// Premium = (max(0, 100100 - 100000) - max(0, 100000 - 100200)) / 100000 = 0.001 (0.10%)
		const positivePremium = calculatePremiumIndex(
			indexPrice,
			new Money('100100'),
			new Money('100200'),
		);
		expect(positivePremium.toFixed()).toBe('0.001');

		// Negative premium: impactBid=99800, impactAsk=99900 -> (0 - 100) / 100000 = -0.001 (-0.10%)
		const negativePremium = calculatePremiumIndex(
			indexPrice,
			new Money('99800'),
			new Money('99900'),
		);
		expect(negativePremium.toFixed()).toBe('-0.001');

		// Deadband (avgPremium = 0): 8h = 0.0001 -> 1h = 0.0001 / 8 = 0.0000125
		expect(
			computeFundingRateFromAvgPremium(new Money('0'), 1).toFixed(),
		).toBe('0.0000125');

		// Positive outside deadband (avgPremium = 0.0020):
		// base8h = 0.0020 + clamp(0.0001 - 0.0020, -0.0005, +0.0005) = 0.0015 -> 1h = 0.0015 / 8 = 0.0001875
		expect(
			computeFundingRateFromAvgPremium(new Money('0.002'), 1).toFixed(),
		).toBe('0.0001875');

		// Clamp ±0.75% BEFORE ÷ 8:
		// High positive avgPremium = 0.05 -> base8h = 0.0495 -> clamped to +0.0075 -> 1h = +0.0009375
		expect(
			computeFundingRateFromAvgPremium(new Money('0.05'), 1).toFixed(),
		).toBe('0.0009375');
		// High negative avgPremium = -0.05 -> base8h = -0.0495 -> clamped to -0.0075 -> 1h = -0.0009375
		expect(
			computeFundingRateFromAvgPremium(new Money('-0.05'), 1).toFixed(),
		).toBe('-0.0009375');
	});

	test('updates fundingRate only at period boundary, settles when gap <= 60s, and skips when gap > 60s', () => {
		const book = createTestBook();
		orderbooks.push(book);

		// Bids above indexPrice = 100: 20 @ 101 ($2,020 >= $2,000) -> impactBid = 101
		// Asks above indexPrice = 100: 20 @ 102 ($2,040 >= $2,000) -> impactAsk = 102
		// Instantaneous premium = (101 - 100) / 100 = +0.01 (+1%)
		addBookLevel(book.bids, '101', '20', 'mm-bid');
		addBookLevel(book.asks, '102', '20', 'mm-ask');

		balances.set('long-user', { available: '100', locked: '50' });
		balances.set('short-user', { available: '100', locked: '50' });
		positions.set(getPositionKey('long-user', book.marketId), {
			userId: 'long-user',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'long',
			qty: '10',
			entryPrice: '100',
			margin: '50',
			leverage: '20',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});
		positions.set(getPositionKey('short-user', book.marketId), {
			userId: 'short-user',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'short',
			qty: '10',
			entryPrice: '100',
			margin: '50',
			leverage: '20',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});

		// Mid-hour ticks stay at fundingRate='0'
		const t1 = applyMarketIndexUpdate(book, '100', '2026-12-01T12:15:00.000Z');
		expect(book.fundingRate).toBe('0');
		expect(t1.fundingSettled).toBeNull();

		const t2 = applyMarketIndexUpdate(book, '100', '2026-12-01T12:59:50.000Z');
		expect(book.fundingRate).toBe('0');
		expect(t2.fundingSettled).toBeNull();
		expect(book.premiumSampleCount).toBe(2);

		// Cross 13:00 boundary within 60s (gap = 12s):
		// avgPremium = +0.01 -> base8h = 0.0095 -> clamped to +0.0075 -> R = 0.0009375
		const tBoundary = applyMarketIndexUpdate(
			book,
			'100',
			'2026-12-01T13:00:02.000Z',
		);
		expect(book.fundingRate).toBe('0.0009375');
		expect(tBoundary.fundingSkipped).toBe(false);
		expect(tBoundary.fundingSettled).not.toBeNull();

		// Verify Nominal Value = markPrice * qty and isolated margin funding cashflow
		const settledMark = new Money(tBoundary.fundingSettled!.markPrice);
		const expectedFunding = settledMark.times('10').times('0.0009375');
		expect(balances.get('long-user')!.available).toBe('100');
		expect(new Money(positions.get(getPositionKey('long-user', book.marketId))!.margin).toFixed()).toBe(
			new Money('50').minus(expectedFunding).toFixed(),
		);
		expect(new Money(balances.get('long-user')!.locked).toFixed()).toBe(
			new Money('50').minus(expectedFunding).toFixed(),
		);
		expect(new Money(balances.get('short-user')!.available).toFixed()).toBe(
			new Money('100').plus(expectedFunding).toFixed(),
		);
		expect(book.premiumSampleCount).toBe(1); // New hour accumulator initialized with 13:00:02 tick

		// Now simulate > 60s gap across 14:00 boundary (last update 13:58:00 -> next 14:00:05, gap = 125s)
		applyMarketIndexUpdate(book, '100', '2026-12-01T13:58:00.000Z');
		const longBeforeSkip = balances.get('long-user')!.available;
		const shortBeforeSkip = balances.get('short-user')!.available;

		const tSkipped = applyMarketIndexUpdate(
			book,
			'100',
			'2026-12-01T14:00:05.000Z',
		);
		expect(tSkipped.fundingSkipped).toBe(true);
		expect(tSkipped.fundingSettled).toBeNull();
		expect(balances.get('long-user')!.available).toBe(longBeforeSkip);
		expect(balances.get('short-user')!.available).toBe(shortBeforeSkip);
		expect(book.premiumSampleCount).toBe(1); // Stale 13h accumulator reset, only 14:00:05 recorded
	});

	test('deducts funding strictly from position.margin (isolated only, never balance.available), and calls hooks on shortfall', () => {
		const book = createTestBook();
		orderbooks.push(book);

		// Long owes: nominal = 100 * 10 = 1000, rate = 0.01 -> owed = 10
		// Payer 1: available = 4 (untouched!), position.margin = 20 -> margin becomes 10 (locked drops by 10), leverage = 100*10/10
		// Payer 2: available = 2 (untouched!), position.margin = 5 -> margin becomes 0, shortfall = 5 -> triggers liquidation + insurance hooks
		balances.set('payer-1', { available: '4', locked: '20' });
		balances.set('payer-2', { available: '2', locked: '5' });
		balances.set('receiver', { available: '0', locked: '100' });

		positions.set(getPositionKey('payer-1', book.marketId), {
			userId: 'payer-1',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'long',
			qty: '10',
			entryPrice: '100',
			margin: '20',
			leverage: '50',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});
		positions.set(getPositionKey('payer-2', book.marketId), {
			userId: 'payer-2',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'long',
			qty: '10',
			entryPrice: '100',
			margin: '5',
			leverage: '200',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});
		positions.set(getPositionKey('receiver', book.marketId), {
			userId: 'receiver',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'short',
			qty: '20',
			entryPrice: '100',
			margin: '100',
			leverage: '20',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});

		const liquidationCalls: LiquidationRequest[] = [];
		const insuranceCalls: InsuranceFundCoverageRequest[] = [];
		setFundingRiskHandlers({
			onLiquidationRequested: (req) => {
				liquidationCalls.push(req);
				return { queued: true, liquidated: false };
			},
			onInsuranceCoverageRequested: (req) => {
				insuranceCalls.push(req);
				return {
					coveredAmount: new Money(0),
					uncoveredAmount: req.shortfall,
				};
			},
		});

		const result = settleMarketFunding(
			book,
			new Money('0.01'),
			new Money('100'),
			Date.parse('2026-12-01T15:00:00.000Z'),
		);

		// Payer 1 assertions: available stays 4 (isolated!), margin 20->10, locked 20->10, effective leverage = 1000/10
		expect(balances.get('payer-1')!.available).toBe('4');
		expect(balances.get('payer-1')!.locked).toBe('10');
		const pos1 = positions.get(getPositionKey('payer-1', book.marketId))!;
		expect(pos1.margin).toBe('10');
		expect(pos1.leverage).toBe(new Money('1000').div('10').toFixed());
		expect(pos1.cumulativeFunding).toBe('-10');

		// Payer 2 assertions: available stays 2 (isolated!), paid margin(5) = 5, 5 shortfall
		expect(balances.get('payer-2')!.available).toBe('2');
		expect(balances.get('payer-2')!.locked).toBe('0');
		const pos2 = positions.get(getPositionKey('payer-2', book.marketId))!;
		expect(pos2.margin).toBe('0');
		expect(pos2.cumulativeFunding).toBe('-5');

		// Hooks called for payer-2 only
		expect(liquidationCalls).toHaveLength(1);
		expect(liquidationCalls[0]!.position.userId).toBe('payer-2');
		expect(liquidationCalls[0]!.shortfall.toFixed()).toBe('5');
		expect(liquidationCalls[0]!.reason).toBe('funding_shortfall');

		expect(insuranceCalls).toHaveLength(1);
		expect(insuranceCalls[0]!.userId).toBe('payer-2');
		expect(insuranceCalls[0]!.shortfall.toFixed()).toBe('5');

		// Without insurance fund, receiver gets exact collected amount (10 + 5 = 15), conserving total system USDC
		expect(result.totalPaid).toBe('15');
		expect(result.totalShortfall).toBe('5');
		expect(result.totalCredited).toBe('15');
		expect(balances.get('receiver')!.available).toBe('15');
	});

	test('enforces maxLeverage = 50x on orders and executes deterministic boundary settlement in handleMarketUpdate', async () => {
		await handleCreateMarket(
			{
				messageType: 'create_market',
				marketId: 'mkt-50x',
				symbol: 'BTC_USDC',
				feeds: [],
				loopbackId: 'lb-mkt',
			},
			{ isReplay: true },
		);

		expect(orderbooks[0]!.maxLeverage).toBe(50);
		expect(orderbooks[0]!.impactMarginNotional).toBe('2000');

		await handleOnramp(
			{
				messageType: 'onramp',
				userId: 'u-1',
				amount: '10000',
				depositAmount: '10000',
				loopbackId: 'lb-onramp',
			},
			{ isReplay: true },
		);

		await handleMarketUpdate(
			{
				messageType: 'market_update',
				marketId: 'mkt-50x',
				indexPrice: '100',
				isOracleHealthy: true,
				updatedAt: '2026-12-01T12:59:55.000Z',
			},
			{ isReplay: true },
		);

		// 51x rejected (no resting bid placed)
		await handleCreateOrder(
			{
				messageType: 'create_order',
				type: 'limit',
				time_in_force: 'gtc',
				userId: 'u-1',
				orderId: 'ord-51x',
				marketId: 'mkt-50x',
				side: 'buy',
				price: '100',
				qty: '1',
				leverage: '51',
				loopbackId: 'lb-51',
			},
			{ isReplay: true },
		);
		expect(orderbooks[0]!.bids.size).toBe(0);

		// 50x accepted
		await handleCreateOrder(
			{
				messageType: 'create_order',
				type: 'limit',
				time_in_force: 'gtc',
				userId: 'u-1',
				orderId: 'ord-50x',
				marketId: 'mkt-50x',
				side: 'buy',
				price: '100',
				qty: '1',
				leverage: '50',
				loopbackId: 'lb-50',
			},
			{ isReplay: true },
		);
		expect(orderbooks[0]!.bids.get('100')?.availableQty).toBe('1');

		// Cross 13:00 boundary within 60s -> fundingRate becomes 0.0001 / 8 = 0.0000125 (deadband on <$2k book)
		await handleMarketUpdate(
			{
				messageType: 'market_update',
				marketId: 'mkt-50x',
				indexPrice: '100',
				isOracleHealthy: true,
				updatedAt: '2026-12-01T13:00:00.000Z',
			},
			{ isReplay: true },
		);
		expect(orderbooks[0]!.fundingRate).toBe('0.0000125');
		expect(orderbooks[0]!.nextFundingTimeMs).toBe(
			Date.parse('2026-12-01T14:00:00.000Z'),
		);
	});

	test('negative funding rate transfers funding from shorts to longs', () => {
		const book = createTestBook();
		orderbooks.push(book);

		balances.set('long-user', { available: '50', locked: '50' });
		balances.set('short-user', { available: '50', locked: '50' });
		positions.set(getPositionKey('long-user', book.marketId), {
			userId: 'long-user',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'long',
			qty: '5',
			entryPrice: '200',
			margin: '50',
			leverage: '20',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});
		positions.set(getPositionKey('short-user', book.marketId), {
			userId: 'short-user',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'short',
			qty: '5',
			entryPrice: '200',
			margin: '50',
			leverage: '20',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});

		// Nominal = 200 * 5 = 1000, fundingRate = -0.0005 -> shorts pay 0.5 to longs
		const res = settleMarketFunding(
			book,
			new Money('-0.0005'),
			new Money('200'),
			Date.parse('2026-12-01T16:00:00.000Z'),
		);

		expect(res.totalPaid).toBe('0.5');
		expect(res.totalCredited).toBe('0.5');
		expect(balances.get('short-user')!.available).toBe('50');
		expect(positions.get(getPositionKey('short-user', book.marketId))!.margin).toBe('49.5');
		expect(balances.get('short-user')!.locked).toBe('49.5');
		expect(balances.get('long-user')!.available).toBe('50.5');
		expect(positions.get(getPositionKey('short-user', book.marketId))!.cumulativeFunding).toBe('-0.5');
		expect(positions.get(getPositionKey('long-user', book.marketId))!.cumulativeFunding).toBe('0.5');
	});
});
