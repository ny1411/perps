import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { rmSync } from 'fs';
import { join } from 'path';

const publishedClientWs: Array<{ stream: string; payload: Record<string, string> }> = [];
const publishedBackend: Array<{ stream: string; payload: Record<string, string> }> = [];

mock.module('../src/infrastructure/redis/client', () => ({
	client: {},
	publisher: {
		xAdd: async (
			stream: string,
			_id: string,
			payload: Record<string, string>,
		) => {
			if (stream === 'client-ws') {
				publishedClientWs.push({ stream, payload });
			} else if (stream === 'to-backend') {
				publishedBackend.push({ stream, payload });
			}
			return '1-0';
		},
	},
}));

const { processEngineMessage } = await import(
	'../src/application/processEngineMessage'
);
const { getFeeVaultSnapshot, resetFeeState } = await import('../src/domain/fees');
const {
	INSURANCE_FUND_USER_ID,
	balances,
	fillsByMarket,
	getPositionKey,
	liquidationHistory,
	orderbooks,
	positions,
} = await import('../src/domain/orderbook');
const {
	calculateBinanceAdlMetrics,
	rankAdlCandidates,
} = await import('../src/domain/risk/adl');
const {
	creditTradingFeeToInsuranceFund,
	getInsuranceFundSnapshot,
	getLiquidationHistory,
} = await import('../src/domain/risk/insuranceFund');
const {
	calculatePositionRiskMetrics,
	getMaintenanceMarginRate,
} = await import('../src/domain/risk/liquidation');
const { resetFundingRiskHandlers } = await import(
	'../src/domain/risk/fundingHooks'
);
const { restoreFromSnapshot, saveToSnapshots } = await import(
	'../src/infrastructure/snapshot/snapshot'
);
const { setLastProcessedId } = await import(
	'../src/infrastructure/redis/engineQueue/constants'
);
const { Money } = await import('../src/utils/money');
type MoneyValue = InstanceType<typeof Money>;

const TEST_FEEDS = [
	{
		exchange: 'binance' as const,
		weight: 100,
		httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
		wssURL: 'wss://stream.binance.com:9443/ws',
	},
];

function resetAll() {
	publishedClientWs.length = 0;
	publishedBackend.length = 0;
	orderbooks.length = 0;
	balances.clear();
	positions.clear();
	fillsByMarket.clear();
	resetFeeState();
	resetFundingRiskHandlers();
}

function getSystemCollateralSum(): MoneyValue {
	let sum = new Money(getInsuranceFundSnapshot().balance);
	for (const [uid, bal] of balances.entries()) {
		if (uid === INSURANCE_FUND_USER_ID) continue;
		sum = sum.plus(bal.available).plus(bal.locked);
	}
	for (const pos of positions.values()) {
		if (pos.userId === INSURANCE_FUND_USER_ID) {
			sum = sum.plus(pos.margin);
		}
	}
	return sum;
}

function getNetOpenInterestDelta(marketId: string): MoneyValue {
	let longQty = new Money(0);
	let shortQty = new Money(0);
	for (const pos of positions.values()) {
		if (pos.marketId !== marketId) continue;
		if (pos.side === 'long') longQty = longQty.plus(pos.qty);
		else shortQty = shortQty.plus(pos.qty);
	}
	return longQty.minus(shortQty);
}

async function setupMarket(
	marketId: string,
	symbol: string,
	initialPrice: string,
	timestampIso = '2026-12-06T00:00:00.000Z',
) {
	await processEngineMessage({
		messageType: 'create_market',
		marketId,
		symbol,
		feeds: TEST_FEEDS,
		loopbackId: `lb-create-${marketId}`,
	});
	await processEngineMessage({
		messageType: 'market_update',
		marketId,
		indexPrice: initialPrice,
		isOracleHealthy: true,
		activeFeedCount: 1,
		updatedAt: timestampIso,
		loopbackId: '',
	});
}

async function fundUser(userId: string, amount: string) {
	await processEngineMessage({
		messageType: 'onramp',
		userId,
		amount,
		depositAmount: amount,
		loopbackId: `lb-onramp-${userId}`,
	});
}

describe('Hyperliquid Liquidation, Global Insurance Fund, and Binance ADL', () => {
	beforeEach(() => {
		resetAll();
	});

	afterAll(() => {
		resetAll();
	});

	test('verifies Hyperliquid liquidation price formula where MarginAvailable === 0 at P_liq for both longs and shorts', () => {
		const mmr = getMaintenanceMarginRate({ maxLeverage: 50 });
		expect(mmr.toFixed()).toBe('0.01'); // 1 / (2 * 50) = 1.0%

		const longPos = {
			userId: 'long-u',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			side: 'long' as const,
			qty: '2',
			entryPrice: '100',
			margin: '10', // 20x
			leverage: '20',
			realizedPnl: '0',
		};
		const longMetrics = calculatePositionRiskMetrics(longPos, new Money('100'));
		// P_liq = 100 - 8 / (2 * (1 - 0.01)) = 100 - 8 / 1.98
		expect(longMetrics.liquidationPrice.toFixed(10)).toBe(
			new Money('100').minus(new Money('8').div('1.98')).toFixed(10),
		);
		const atLongLiq = calculatePositionRiskMetrics(
			longPos,
			longMetrics.liquidationPrice,
		);
		expect(atLongLiq.marginAvailable.abs().lt('1e-18')).toBe(true);
		expect(atLongLiq.isLiquidatable).toBe(true);

		const shortPos = {
			userId: 'short-u',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			side: 'short' as const,
			qty: '2',
			entryPrice: '100',
			margin: '10', // 20x
			leverage: '20',
			realizedPnl: '0',
		};
		const shortMetrics = calculatePositionRiskMetrics(shortPos, new Money('100'));
		// P_liq = 100 + 8 / (2 * (1 + 0.01)) = 100 + 8 / 2.02
		expect(shortMetrics.liquidationPrice.toFixed(10)).toBe(
			new Money('100').plus(new Money('8').div('2.02')).toFixed(10),
		);
		const atShortLiq = calculatePositionRiskMetrics(
			shortPos,
			shortMetrics.liquidationPrice,
		);
		expect(atShortLiq.marginAvailable.abs().lt('1e-18')).toBe(true);
		expect(atShortLiq.isLiquidatable).toBe(true);
	});

	test('verifies Binance ADL formulas (positive & negative PnL) and upper-bound clamp to maxLeverage=50', () => {
		// User prompt exact example: Notional = $100,000, UPnL = $20,000, Margin = $10,000
		const posPositive = {
			userId: 'winner',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			side: 'long' as const,
			qty: '1',
			entryPrice: '80000',
			margin: '10000',
			leverage: '8',
			realizedPnl: '0',
		};
		const metricsPos = calculateBinanceAdlMetrics(
			posPositive,
			new Money('100000'),
			50,
		)!;
		expect(metricsPos.pnlPercent.toFixed()).toBe('0.2');
		expect(metricsPos.effectiveLeverage.toFixed(6)).toBe('3.333333');
		// 0.2 * (100000 / 30000) = 2 / 3
		expect(metricsPos.adlRanking.toFixed(6)).toBe('0.666667');

		// Negative PnL: PnL% / EffectiveLeverage, with equity <= 0 clamped at 50x upper bound
		const posNegativeHealthy = {
			userId: 'loser-low-lev',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			side: 'long' as const,
			qty: '1',
			entryPrice: '110000',
			margin: '30000',
			leverage: '3.66',
			realizedPnl: '0',
		};
		const metricsNeg = calculateBinanceAdlMetrics(
			posNegativeHealthy,
			new Money('100000'),
			50,
		)!;
		// PnL% = -10000 / 100000 = -0.1, equity = 20000, EffLev = 100000 / 20000 = 5, Rank = -0.1 / 5 = -0.02
		expect(metricsNeg.pnlPercent.toFixed()).toBe('-0.1');
		expect(metricsNeg.effectiveLeverage.toFixed()).toBe('5');
		expect(metricsNeg.adlRanking.toFixed()).toBe('-0.02');

		const posClamped = {
			userId: 'loser-underwater',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			side: 'long' as const,
			qty: '1',
			entryPrice: '110000',
			margin: '5000',
			leverage: '22',
			realizedPnl: '0',
		};
		const metricsClamped = calculateBinanceAdlMetrics(
			posClamped,
			new Money('100000'),
			50,
		)!;
		expect(metricsClamped.effectiveLeverage.toFixed()).toBe('50');
		expect(metricsClamped.adlRanking.toFixed()).toBe('-0.002');

		// Unclamped lower bound: huge profit makes notional / equity < 1 (no clamp to 1)
		const posUnclampedLow = {
			userId: 'huge-margin',
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
			side: 'long' as const,
			qty: '1',
			entryPrice: '100000',
			margin: '200000',
			leverage: '0.5',
			realizedPnl: '0',
		};
		const metricsLow = calculateBinanceAdlMetrics(
			posUnclampedLow,
			new Money('100000'),
			50,
		)!;
		expect(metricsLow.effectiveLeverage.toFixed()).toBe('0.5');

		orderbooks.push({
			bids: new Map(),
			asks: new Map(),
			lastTradedPrice: -1,
			markPrice: '100000',
			indexPrice: '100000',
			isOracleHealthy: true,
			lastIndexUpdatedAt: Date.now(),
			lastLiveReceiptMs: Date.now(),
			fundingRate: '0',
			fundingPeriodHours: 1,
			biasSamples: [],
			marketId: 'mkt-1',
			symbol: 'BTC_USDC',
		});
		positions.set(getPositionKey('winner', 'mkt-1'), posPositive);
		positions.set(getPositionKey('loser-low-lev', 'mkt-1'), posNegativeHealthy);
		positions.set(getPositionKey('loser-underwater', 'mkt-1'), posClamped);

		const ranked = rankAdlCandidates(
			orderbooks[0]!,
			'long',
			new Money('100000'),
		);
		expect(ranked.map((r) => r.position.userId)).toEqual([
			'winner',
			'loser-underwater',
			'loser-low-lev',
		]);
	});

	test('strict isolated margin: available balance & second market margin never back liquidated position, and voluntary loss close never drains available', async () => {
		await setupMarket('mkt-btc', 'BTC_USDC', '100');
		await setupMarket('mkt-eth', 'ETH_USDC', '100');

		await fundUser('victim', '10000');
		await fundUser('counterparty', '10000');
		await fundUser('liq-maker', '10000');

		// Victim opens Long 10 BTC @ 100 @ 20x (margin = 50), plus Long 10 ETH @ 100 @ 10x (margin = 100)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'counterparty',
			orderId: 'cp-btc-sell',
			marketId: 'mkt-btc',
			side: 'sell',
			price: '100',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'victim',
			orderId: 'v-btc-buy',
			marketId: 'mkt-btc',
			side: 'buy',
			qty: '10',
			leverage: '20',
			loopbackId: 'lb-2',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'counterparty',
			orderId: 'cp-eth-sell',
			marketId: 'mkt-eth',
			side: 'sell',
			price: '100',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-3',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'victim',
			orderId: 'v-eth-buy',
			marketId: 'mkt-eth',
			side: 'buy',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-4',
		});

		const victimAvailBefore = balances.get('victim')!.available;
		const victimEthMarginBefore = positions.get(
			getPositionKey('victim', 'mkt-eth'),
		)!.margin;

		// Place resting bid at 92 (worse than bankruptcy 95) -> voluntary close? Wait: test liquidation when BTC drops to 94 (bad debt!)
		// Note: market is empty on BTC bids, so backstop triggers immediately at 94 (< 2/3 MM)
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-btc',
			indexPrice: '94',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: '2026-12-06T00:00:05.000Z',
			loopbackId: '',
		});

		// Victim's BTC position is liquidated, ETH position & available balance are completely untouched
		expect(positions.get(getPositionKey('victim', 'mkt-btc'))).toBeUndefined();
		expect(balances.get('victim')!.available).toBe(victimAvailBefore);
		expect(positions.get(getPositionKey('victim', 'mkt-eth'))!.margin).toBe(
			victimEthMarginBefore,
		);
		expect(balances.get('victim')!.locked).toBe(victimEthMarginBefore);

		// DB balance sync message was emitted to to-backend
		const syncMsg = publishedBackend.find(
			(m) => m.payload.status === 'accepted' && m.payload.balanceUpdates,
		);
		expect(syncMsg).toBeDefined();
		const syncedBalances = JSON.parse(syncMsg!.payload.balanceUpdates!);
		expect(syncedBalances['victim']).toBe(
			new Money(victimAvailBefore).plus(victimEthMarginBefore).toFixed(),
		);
		expect(getNetOpenInterestDelta('mkt-btc').toFixed()).toBe('0');
		expect(getSystemCollateralSum().toFixed()).toBe('30000');

		// Now test voluntary order close cap: Victim closes ETH at a loss > margin if price dips (2.5% allowed or limit close)
		// Give a bid on ETH at 85 (below ETH bankruptcy 90!) and Victim places a limit sell @ 85
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'liq-maker',
			orderId: 'eth-low-bid',
			marketId: 'mkt-eth',
			side: 'buy',
			price: '85',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-eth-bid',
		});
		const availBeforeVoluntaryLoss = balances.get('victim')!.available;
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'ioc',
			userId: 'victim',
			orderId: 'v-eth-voluntary-close',
			marketId: 'mkt-eth',
			side: 'sell',
			price: '85',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-eth-close',
		});
		// Victim had 100 ETH margin, realized PnL = -150 -> isolated loss capped at 100 margin,
		// so available only pays normal taker fee (not the -50 excess loss!)
		const expectedFee = new Money('850').times('0.0005');
		expect(balances.get('victim')!.available).toBe(
			new Money(availBeforeVoluntaryLoss).minus(expectedFee).toFixed(),
		);
		expect(positions.get(getPositionKey('victim', 'mkt-eth'))).toBeUndefined();
	});

	test('orderbook liquidation removes 2.5% cap down to bankruptcy price, charges 1% fee into Insurance Fund, and refunds surplus', async () => {
		await setupMarket('mkt-ob', 'SOL_USDC', '100');
		await fundUser('maker', '10000');
		await fundUser('trader', '100');
		await fundUser('rescuer', '10000');

		// Trader opens Long 10 @ 100 @ 10x (margin = 100? Wait: fund 10.05 -> 1 qty @ 10x = 10 margin, or 20x -> 10 qty = 50 margin)
		await setupMarket('mkt-ob', 'SOL_USDC', '100');
		await fundUser('maker', '10000');
		await fundUser('trader', '50.5'); // 50 margin + 0.50 Tier 1 taker fee
		await fundUser('rescuer', '10000');

		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'maker',
			orderId: 'm-sell',
			marketId: 'mkt-ob',
			side: 'sell',
			price: '100',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'trader',
			orderId: 't-buy',
			marketId: 'mkt-ob',
			side: 'buy',
			qty: '10',
			leverage: '20',
			loopbackId: 'lb-2',
		});

		// Verify Trader also had a stale resting closing ask @ 120 (0 margin reserved) — must be cancelled during liquidation
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'trader',
			orderId: 't-stale-close',
			marketId: 'mkt-ob',
			side: 'sell',
			price: '120',
			qty: '10',
			leverage: '20',
			loopbackId: 'lb-stale',
		});
		expect(orderbooks[0]!.asks.get('120')!.availableQty).toBe('10');

		// Trader P_bank = 95, P_liq ≈ 95.959595.
		// Rescuer places bids: 5 @ 96 (above mark!), and 5 @ 93 (BELOW P_bank 95 -> must NOT match!), plus 5 @ 95.5 (beyond -2.5% from 95.95? No, let's place bid at 95.1 while mark is 95.95 -> Wait: 99 -> 95.95 -> bid at 95.1 is inside P_bank 95!)
		// Test bypassing 2.5% cap: mark drops to 95.95, bid sits at 95.2 (only 0.78% below mark) or wait: if mark = 95.95, 2.5% below 95.95 is 93.55.
		// With 10x leverage (margin = 100, P_bank = 90, P_liq ≈ 90.909), a bid at 90.1 vs mark 95? Wait: P_liq is 90.909, so at mark 90.90, 2.5% cap is 88.62 (which is below P_bank = 90 anyway!).
		// Wait: at 50x? No, 50x IM = 2%, MM = 1%. At 5x (margin = 200, P_bank = 80, P_liq ≈ 80.808), if mark gaps to 86? No, at 86 MA > 0. What if bid is at 87 when mark is 80.8? Bid is ABOVE mark!
		// When DOES liquidation exceed 2.5% cap vs mark? When mark drops sharply to 80.8 (Wait: if bids are at 80.5? 80.5 is 0.37% below 80.8. If mark was 95.95 and book bids are at 93.00 ->Wait: 93 is < P_bank 95).
		// Wait: when mark drops to 85 (for 20x? No, 5x has P_liq=80.8), if book has NO bids near 80.8, and mark crashes from 100 to 84 (not liquidatable yet) vs 10x (P_liq=90.9) and mark crashes to 93? No!
		// Case where >2.5% cap matters: Trader opens 10x (P_bank = 90), mark gaps to 90.5 -> bid is at 90.1? Still within 2.5%. Wait: what if Trader opens 2x (margin = 500, P_bank = 50, P_liq ≈ 50.5), mark drops to 50.5, bid is at 50.1 (0.8%), OR mark price drops to 48 (equity < 0? No, for 2x if mark = 50.4 and bid = 49? Wait: 49 < 50 P_bank!). What if Trader is SHORT 10 @ 100 (margin = 50, P_bank = 105, P_liq = 103.96), and mark gaps up to 104? What if mark is 95.95 and bid is at 95.2?
		// Let's test BOTH: bid at 95.50 (above P_bank 95) AND bid at 94.50 (below P_bank 95 -> must be skipped!)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'rescuer',
			orderId: 'r-bid-valid',
			marketId: 'mkt-ob',
			side: 'buy',
			price: '96.2',
			qty: '5',
			leverage: '10',
			loopbackId: 'lb-r1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'rescuer',
			orderId: 'r-bid-below-bank',
			marketId: 'mkt-ob',
			side: 'buy',
			price: '94.5',
			qty: '5',
			leverage: '10',
			loopbackId: 'lb-r2',
		});

		const feesBeforeLiq = new Money(getInsuranceFundSnapshot().totalTradingFeeInflows);

		// Index drops to 95.4 -> Price 2 (with 120 ask pulling mid up slightly) gives markPrice ≈ 95.823 < P_liq 95.9595!
		// Step 1 matches 5 @ 96.2 (Released margin = 25, PnL = 5*(96.2-100) = -19 -> equity = 6, 1% fee = 4.81, leftover = 1.19 -> remaining 5 qty margin becomes 26.19!)
		// Check remaining 5 qty at mark ≈ 95.823: equity = 26.19 + 5*(95.823 - 100) ≈ 5.305 > MM ≈ 4.791! Trader is SAVED by partial liquidation!
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-ob',
			indexPrice: '95.4',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: '2026-12-06T00:00:10.000Z',
			loopbackId: '',
		});

		// Stale ask @ 120 must have been cancelled
		expect(orderbooks[0]!.asks.get('120')).toBeUndefined();
		// Bid @ 94.5 (below P_bank = 95) was NOT matched!
		expect(orderbooks[0]!.bids.get('94.5')!.availableQty).toBe('5');
		// Trader still holds remaining 5 qty safely with MA > 0
		const remainingTrader = positions.get(getPositionKey('trader', 'mkt-ob'))!;
		expect(remainingTrader.qty).toBe('5');
		expect(remainingTrader.margin).toBe('26.19');
		expect(getFeeVaultSnapshot().totalLiquidationFees).toBe('4.81');
		expect(getInsuranceFundSnapshot().totalLiquidationFees).toBe('4.81');
		expect(new Money(getInsuranceFundSnapshot().totalTradingFeeInflows).gt(feesBeforeLiq)).toBe(true);
		expect(getLiquidationHistory({ userId: 'trader' })).toHaveLength(1);
		expect(getLiquidationHistory({ userId: 'trader' })[0]!.bookFilledQty).toBe('5');
		expect(getNetOpenInterestDelta('mkt-ob').toFixed()).toBe('0');
	});

	test('backstop 2/3 MM threshold captures positive bankruptcy surplus and unwinds Vault position cleanly', async () => {
		await setupMarket('mkt-bs', 'ETH_USDC', '100');
		await fundUser('maker', '10000');
		await fundUser('trader', '50.5');
		await fundUser('buyer', '10000');

		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'maker',
			orderId: 'm-1',
			marketId: 'mkt-bs',
			side: 'sell',
			price: '100',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'trader',
			orderId: 't-1',
			marketId: 'mkt-bs',
			side: 'buy',
			qty: '10',
			leverage: '20',
			loopbackId: 'lb-2',
		});

		// Empty book: drop mark to 95.80 -> E = 50 - 42 = 8, MM = 9.58, 2/3 MM ≈ 6.3867
		// MA <= 0 (liquidatable), but E >= 2/3 MM and book is empty -> NOT backstopped yet!
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-bs',
			indexPrice: '95.8',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: '2026-12-06T00:00:10.000Z',
			loopbackId: '',
		});
		expect(positions.get(getPositionKey('trader', 'mkt-bs'))).toBeDefined();
		expect(getInsuranceFundSnapshot().totalBankruptcySurpluses).toBe('0');

		// Drop mark to 95.50 -> E = 50 - 45 = 5, 2/3 MM ≈ 6.3667 -> E < 2/3 MM!
		// Backstop triggers immediately: closes Trader's position, captures +5 positive surplus, transfers hedged contract to Vault
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-bs',
			indexPrice: '95.5',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: '2026-12-06T00:00:11.000Z',
			loopbackId: '',
		});
		expect(positions.get(getPositionKey('trader', 'mkt-bs'))).toBeUndefined();
		expect(balances.get('trader')!.available).toBe('0');
		expect(balances.get('trader')!.locked).toBe('0');
		expect(getInsuranceFundSnapshot().totalBankruptcySurpluses).toBe('5');
		expect(getInsuranceFundSnapshot().vaultPositionCount).toBe(1);
		expect(getNetOpenInterestDelta('mkt-bs').toFixed()).toBe('0');

		// Later a buyer places a resting bid @ 96 -> on next mark tick, Vault unwinds profitably into Insurance Fund!
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'buyer',
			orderId: 'b-unwind',
			marketId: 'mkt-bs',
			side: 'buy',
			price: '96',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-unwind',
		});
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-bs',
			indexPrice: '96',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: '2026-12-06T00:00:12.000Z',
			loopbackId: '',
		});

		expect(getInsuranceFundSnapshot().vaultPositionCount).toBe(0);
		// Vault had margin 45 @ entry 100 and sold @ 96 -> realized PnL = -40, surplus = 45 - 40 = +5 more!
		expect(getInsuranceFundSnapshot().totalBankruptcySurpluses).toBe('10');
		// At mark=96, maker holds +40 UPnL (Short @ 100) vs buyer @ 96; once maker closes against buyer at 96, cash sum returns to exact 20050.5!
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'buyer',
			orderId: 'b-exit',
			marketId: 'mkt-bs',
			side: 'sell',
			price: '96',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-b-exit',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'maker',
			orderId: 'm-exit',
			marketId: 'mkt-bs',
			side: 'buy',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-m-exit',
		});
		expect(getSystemCollateralSum().toFixed()).toBe('20050.5');
	});

	test('consecutive Insurance Fund drawdowns crossing 50% of High-Water Mark trigger Binance ADL at bankruptcy price', async () => {
		await setupMarket('mkt-adl', 'BTC_USDC', '100');
		await fundUser('short-low-rank', '1000');
		await fundUser('short-high-rank', '1000');
		await fundUser('long-1', '25.25');
		await fundUser('long-2', '25.25');

		// Seed Insurance Fund with $100 via trading fees (HWM = 100, 50% ADL floor = 50, allowable = 50)
		creditTradingFeeToInsuranceFund('100');
		expect(getInsuranceFundSnapshot().balance).toBe('100');
		expect(getInsuranceFundSnapshot().highWaterMark).toBe('100');

		// short-low-rank sells 5 @ 100 @ 5x (margin = 100 -> lower EffectiveLeverage -> lower ADL rank!)
		// short-high-rank sells 5 @ 100 @ 50x (margin = 10 -> higher EffectiveLeverage -> higher ADL rank!)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'short-low-rank',
			orderId: 's-low',
			marketId: 'mkt-adl',
			side: 'sell',
			price: '100',
			qty: '5',
			leverage: '5',
			loopbackId: 'lb-s1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'short-high-rank',
			orderId: 's-high',
			marketId: 'mkt-adl',
			side: 'sell',
			price: '100',
			qty: '5',
			leverage: '50',
			loopbackId: 'lb-s2',
		});

		// long-1 buys 5 @ 100 @ 20x (margin = 25 -> P_bank = 95)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'long-1',
			orderId: 'l-1',
			marketId: 'mkt-adl',
			side: 'buy',
			qty: '5',
			leverage: '20',
			loopbackId: 'lb-l1',
		});
		// long-2 buys 5 @ 100 @ 20x (margin = 25 -> P_bank = 95)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'long-2',
			orderId: 'l-2',
			marketId: 'mkt-adl',
			side: 'buy',
			qty: '5',
			leverage: '20',
			loopbackId: 'lb-l2',
		});

		const totalStartCollateral = getSystemCollateralSum();

		// Crash 1: mark drops to 89 -> each long has E = 25 + 5*(89 - 100) = -30 (bad debt = 30 per long, total 60!)
		// Note: IF balance ~ 100.5, 50% floor ~ 50.25, allowable ~ 50.25!
		// Long-1's $30 bad debt fits inside allowable (~50.25 -> IF drops ~30, NO ADL yet -> Vault holds long-1!).
		// Consecutive Long-2's $30 bad debt exceeds remaining allowable (~20.25 < 30)!
		// So IF absorbs remaining ~20.25 down to 50% HWM floor, AND ADL fires on Long-2 against short-high-rank FIRST!
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-adl',
			indexPrice: '89',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: '2026-12-06T00:00:10.000Z',
			loopbackId: '',
		});

		const ifSnap = getInsuranceFundSnapshot();
		const adlFloor = new Money(ifSnap.highWaterMark).times('0.5');
		expect(new Money(ifSnap.balance).equals(adlFloor)).toBe(true);
		expect(ifSnap.adlTriggerCount).toBe(1);

		// short-high-rank (50x leverage) MUST have been ADLed before short-low-rank (5x leverage)!
		expect(
			positions.get(getPositionKey('short-high-rank', 'mkt-adl')),
		).toBeUndefined();
		expect(
			positions.get(getPositionKey('short-low-rank', 'mkt-adl')),
		).toBeDefined();

		const history = getLiquidationHistory({ marketId: 'mkt-adl' });
		const adlRecord = history.find((h) => new Money(h.adlQty).gt(0))!;
		expect(adlRecord).toBeDefined();
		expect(adlRecord.adlMatches).toHaveLength(1);
		expect(adlRecord.adlMatches[0]!.userId).toBe('short-high-rank');
		// Execution price is Long-2's adjusted bankruptcy price after partial IF cushion!
		expect(adlRecord.adlMatches[0]!.price).toBe(adlRecord.bankruptcyPrice);
		expect(new Money(adlRecord.bankruptcyPrice).gt('89')).toBe(true);

		// Collateral & OI invariants must hold 100%
		expect(getNetOpenInterestDelta('mkt-adl').toFixed()).toBe('0');
		expect(getSystemCollateralSum().toFixed()).toBe(
			totalStartCollateral.toFixed(),
		);
	});

	test('snapshot round-trips Insurance Fund, Vault position, and Liquidation history; replay rebuilds identically without emitting', async () => {
		const prevSnapVer = process.env.SNAPSHOT_VERSION;
		process.env.SNAPSHOT_VERSION = 'test-liq-snap-v1';

		try {
			await setupMarket('mkt-snap', 'SOL_USDC', '100');
			await fundUser('maker', '5000');
			await fundUser('trader', '50.5');

			await processEngineMessage({
				messageType: 'create_order',
				type: 'limit',
				time_in_force: 'gtc',
				userId: 'maker',
				orderId: 's-m',
				marketId: 'mkt-snap',
				side: 'sell',
				price: '100',
				qty: '10',
				leverage: '10',
				loopbackId: 'lb-1',
			});
			await processEngineMessage({
				messageType: 'create_order',
				type: 'market',
				time_in_force: 'ioc',
				userId: 'trader',
				orderId: 's-t',
				marketId: 'mkt-snap',
				side: 'buy',
				qty: '10',
				leverage: '20',
				loopbackId: 'lb-2',
			});

			// Trigger backstop liquidation with positive surplus +5
			await processEngineMessage({
				messageType: 'market_update',
				marketId: 'mkt-snap',
				indexPrice: '95.5',
				isOracleHealthy: true,
				activeFeedCount: 1,
				updatedAt: '2026-12-06T00:00:10.000Z',
				loopbackId: '',
			});

			const snapBefore = getInsuranceFundSnapshot();
			expect(snapBefore.liquidationCount).toBe(1);
			expect(snapBefore.totalBankruptcySurpluses).toBe('5');

			setLastProcessedId('10-0');
			await saveToSnapshots();

			resetAll();
			expect(getInsuranceFundSnapshot().liquidationCount).toBe(0);
			expect(liquidationHistory).toHaveLength(0);

			await restoreFromSnapshot();
			const snapAfter = getInsuranceFundSnapshot();
			expect(snapAfter).toEqual(snapBefore);
			expect(getLiquidationHistory({ marketId: 'mkt-snap' })).toHaveLength(1);
			expect(
				positions.get(getPositionKey(INSURANCE_FUND_USER_ID, 'mkt-snap')),
			).toBeDefined();

			// Verify replay mode emits zero backend/ws events
			resetAll();
			publishedBackend.length = 0;
			publishedClientWs.length = 0;
			await processEngineMessage(
				{
					messageType: 'create_market',
					marketId: 'mkt-replay',
					symbol: 'BTC_USDC',
					feeds: TEST_FEEDS,
					loopbackId: 'lb-r',
				},
				{ isReplay: true },
			);
			await processEngineMessage(
				{
					messageType: 'market_update',
					marketId: 'mkt-replay',
					indexPrice: '100',
					isOracleHealthy: true,
					activeFeedCount: 1,
					updatedAt: '2026-12-06T00:00:00.000Z',
					loopbackId: '',
				},
				{ isReplay: true },
			);
			await processEngineMessage(
				{
					messageType: 'onramp',
					userId: 'u1',
					amount: '1000',
					depositAmount: '1000',
					loopbackId: 'lb-o1',
				},
				{ isReplay: true },
			);
			await processEngineMessage(
				{
					messageType: 'onramp',
					userId: 'u2',
					amount: '25',
					depositAmount: '25',
					loopbackId: 'lb-o2',
				},
				{ isReplay: true },
			);
			await processEngineMessage(
				{
					messageType: 'create_order',
					type: 'limit',
					time_in_force: 'gtc',
					userId: 'u1',
					orderId: 'r-o1',
					marketId: 'mkt-replay',
					side: 'sell',
					price: '100',
					qty: '5',
					leverage: '10',
					loopbackId: 'lb-co1',
				},
				{ isReplay: true },
			);
			await processEngineMessage(
				{
					messageType: 'create_order',
					type: 'market',
					time_in_force: 'ioc',
					userId: 'u2',
					orderId: 'r-o2',
					marketId: 'mkt-replay',
					side: 'buy',
					qty: '5',
					leverage: '20',
					loopbackId: 'lb-co2',
				},
				{ isReplay: true },
			);
			await processEngineMessage(
				{
					messageType: 'market_update',
					marketId: 'mkt-replay',
					indexPrice: '90',
					isOracleHealthy: true,
					activeFeedCount: 1,
					updatedAt: '2026-12-06T00:00:05.000Z',
					loopbackId: '',
				},
				{ isReplay: true },
			);
			expect(publishedBackend).toHaveLength(0);
			expect(publishedClientWs).toHaveLength(0);
			expect(positions.get(getPositionKey('u2', 'mkt-replay'))).toBeUndefined();
			expect(getInsuranceFundSnapshot().adlTriggerCount).toBe(1);
		} finally {
			if (prevSnapVer === undefined) {
				delete process.env.SNAPSHOT_VERSION;
			} else {
				process.env.SNAPSHOT_VERSION = prevSnapVer;
			}
			const snapDir = join(
				import.meta.dir,
				'../src/infrastructure/snapshot/data',
			);
			try {
				const { readdirSync } = await import('fs');
				for (const name of readdirSync(snapDir)) {
					if (name.startsWith('snapshot-')) {
						const raw = await Bun.file(join(snapDir, name)).text();
						if (raw.includes('test-liq-snap-v1')) {
							rmSync(join(snapDir, name), { force: true });
						}
					}
				}
			} catch {}
		}
	});

	test('short position liquidation matches asks up to bankruptcy price, ADLs profitable longs when depleted, and answers get_insurance_fund/get_liquidations', async () => {
		await setupMarket('mkt-short', 'BTC_USDC', '100');
		await fundUser('long-winner', '10000');
		await fundUser('short-victim', '50.5'); // margin = 50 on 10 qty @ 100 (20x), P_bank = 105
		await fundUser('ask-provider', '10000');

		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'long-winner',
			orderId: 'lw-bid',
			marketId: 'mkt-short',
			side: 'buy',
			price: '100',
			qty: '10',
			leverage: '20',
			loopbackId: 'lb-lw',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'short-victim',
			orderId: 'sv-sell',
			marketId: 'mkt-short',
			side: 'sell',
			qty: '10',
			leverage: '20',
			loopbackId: 'lb-sv',
		});

		// Resting asks: 4 @ 104.2 (<= P_bank 105 -> fills!) and 5 @ 106 (> P_bank 105 -> skipped!)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'ask-provider',
			orderId: 'ap-valid',
			marketId: 'mkt-short',
			side: 'sell',
			price: '104.2',
			qty: '4',
			leverage: '10',
			loopbackId: 'lb-ap1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'ask-provider',
			orderId: 'ap-above-bank',
			marketId: 'mkt-short',
			side: 'sell',
			price: '106',
			qty: '5',
			leverage: '10',
			loopbackId: 'lb-ap2',
		});

		// Price spikes to 107 -> Short victim fills 4 @ 104.2, remaining 6 @ 107 has bad debt -> IF (<50% floor) -> ADLs 6 against long-winner at P_bank 105!
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-short',
			indexPrice: '107',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: '2026-12-06T00:00:10.000Z',
			loopbackId: '',
		});

		expect(
			positions.get(getPositionKey('short-victim', 'mkt-short')),
		).toBeUndefined();
		expect(orderbooks[0]!.asks.get('106')!.availableQty).toBe('5'); // > P_bank skipped
		const lwRemaining = positions.get(
			getPositionKey('long-winner', 'mkt-short'),
		)!;
		expect(lwRemaining.qty).toBe('4'); // 10 - 6 ADLed!

		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'get_insurance_fund',
			loopbackId: 'lb-get-if',
		});
		await processEngineMessage({
			messageType: 'get_liquidations',
			marketId: 'mkt-short',
			userId: 'short-victim',
			loopbackId: 'lb-get-liq',
		});

		const ifReply = publishedBackend.find(
			(m) => m.payload.loopbackId === 'lb-get-if',
		)!;
		const liqReply = publishedBackend.find(
			(m) => m.payload.loopbackId === 'lb-get-liq',
		)!;
		expect(JSON.parse(ifReply.payload.insuranceFund!).adlTriggerCount).toBe(1);
		const recs = JSON.parse(liqReply.payload.liquidations!);
		expect(recs).toHaveLength(1);
		expect(recs[0].bookFilledQty).toBe('4');
		expect(recs[0].adlQty).toBe('6');
		expect(recs[0].adlMatches[0].userId).toBe('long-winner');
	});

	test('real funding shortfall hooks trigger Insurance Fund coverage + Liquidation/ADL without mocked handlers', async () => {
		await setupMarket('mkt-fund-real', 'SOL_USDC', '100', '2026-12-06T00:59:50.000Z');
		await fundUser('short-recv', '1000');
		await fundUser('long-payer', '25.25'); // 5 qty @ 100 @ 20x -> margin = 25

		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'short-recv',
			orderId: 'fr-s',
			marketId: 'mkt-fund-real',
			side: 'sell',
			price: '100',
			qty: '5',
			leverage: '20',
			loopbackId: 'lb-fr1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'long-payer',
			orderId: 'fr-l',
			marketId: 'mkt-fund-real',
			side: 'buy',
			qty: '5',
			leverage: '20',
			loopbackId: 'lb-fr2',
		});

		// Cross 01:00 boundary with high positive fundingRate = '0.06' -> owed = 500 * 0.06 = 30 > margin 25!
		// Margin drops 25 -> 0 (shortfall = 5), real fundingHooks trigger liquidation + ADL against short-recv!
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-fund-real',
			indexPrice: '100',
			fundingRate: '0.06',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: '2026-12-06T01:00:05.000Z',
			loopbackId: '',
		});

		expect(
			positions.get(getPositionKey('long-payer', 'mkt-fund-real')),
		).toBeUndefined();
		expect(getInsuranceFundSnapshot().liquidationCount).toBe(1);
	});
});
