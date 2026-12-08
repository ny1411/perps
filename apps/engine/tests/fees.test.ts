import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import {
	DEFAULT_FEE_TIERS,
	VOLUME_WINDOW_MS,
	resolveFeeTierForVolume,
} from 'commons';

const publishedBackend: Array<{ stream: string; payload: Record<string, string> }> = [];

mock.module('../src/infrastructure/redis/client', () => ({
	client: {},
	publisher: {
		xAdd: async (stream: string, _id: string, payload: Record<string, string>) => {
			if (stream === 'to-backend') {
				publishedBackend.push({ stream, payload });
			}
			return '1-0';
		},
	},
}));

const { processEngineMessage } = await import(
	'../src/application/processEngineMessage'
);
const {
	getFeeScheduleResponse,
	getFeeVaultSnapshot,
	getUser30dVolume,
	getUserFeeProfile,
	getUserFeeRates,
	recordUserTradeVolume,
	resetFeeState,
} = await import('../src/domain/fees');
const {
	balances,
	fillsByMarket,
	orderbooks,
	positions,
	userVolumes,
} = await import('../src/domain/orderbook');
const { matchLimitOrder } = await import(
	'../src/domain/matching/limitMatching'
);
const { matchMarketOrder } = await import(
	'../src/domain/matching/marketMatching'
);
const { settleMarketFunding } = await import('../src/domain/pricing/funding');
const { getConfiguredLiquidationFeeRate } = await import(
	'../src/domain/risk/fundingHooks'
);
const { settleFills } = await import('../src/domain/settlements');
const { restoreFromSnapshot, saveToSnapshots } = await import(
	'../src/infrastructure/snapshot/snapshot'
);
const { setLastProcessedId } = await import(
	'../src/infrastructure/redis/engineQueue/constants'
);
const { Money } = await import('../src/utils/money');

function resetEngine() {
	publishedBackend.length = 0;
	orderbooks.length = 0;
	balances.clear();
	positions.clear();
	fillsByMarket.clear();
	resetFeeState();
}

const TEST_FEEDS = [
	{
		exchange: 'binance' as const,
		weight: 100,
		httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
		wssURL: 'wss://stream.binance.com:9443/ws',
	},
];

describe('Volume-tiered trading fees, 0% funding fee, and feeVault accounting', () => {
	beforeEach(() => {
		resetEngine();
	});

	afterAll(() => {
		resetEngine();
	});

	test('resolves all 11 volume tiers accurately across threshold boundaries', () => {
		const cases: Array<[string, string, string, string]> = [
			['0', 'Tier 1', '0.00020', '0.00050'],
			['499999.999999', 'Tier 1', '0.00020', '0.00050'],
			['500000', 'Tier 2', '0.00019', '0.00045'],
			['999999.99', 'Tier 2', '0.00019', '0.00045'],
			['1000000', 'Tier 3', '0.00018', '0.00040'],
			['5000000', 'Tier 4', '0.00016', '0.00035'],
			['10000000', 'Tier 5', '0.00013', '0.00030'],
			['25000000', 'Tier 6', '0.00010', '0.00028'],
			['50000000', 'VIP 1', '0.00010', '0.00026'],
			['100000000', 'VIP 2', '0.00008', '0.00024'],
			['150000000', 'VIP 3', '0.00005', '0.00022'],
			['200000000', 'VIP 4', '0', '0.00020'],
			['250000000', 'VIP 5', '0', '0.00015'],
			['900000000', 'VIP 5', '0', '0.00015'],
		];

		expect(DEFAULT_FEE_TIERS).toHaveLength(11);
		for (const [volume, expectedName, expectedMaker, expectedTaker] of cases) {
			const tier = resolveFeeTierForVolume(volume);
			expect(tier.name).toBe(expectedName);
			expect(tier.makerFeeRate).toBe(expectedMaker);
			expect(tier.takerFeeRate).toBe(expectedTaker);
		}
	});

	test('tracks rolling 30-day trading volume and expires entries after 30 days', () => {
		const t0 = Date.parse('2026-11-01T00:00:00.000Z');
		recordUserTradeVolume('vol-user', '300000', t0);
		recordUserTradeVolume('vol-user', '250000', t0 + 5 * 24 * 60 * 60 * 1000);

		expect(getUser30dVolume('vol-user', t0 + 6 * 24 * 60 * 60 * 1000).toFixed()).toBe(
			'550000',
		);
		expect(getUserFeeProfile('vol-user', t0 + 6 * 24 * 60 * 60 * 1000).tierName).toBe(
			'Tier 2',
		);

		// At exact 30d after t0, the first $300k expires leaving $250k -> back to Tier 1
		const afterFirstExpiry = t0 + VOLUME_WINDOW_MS;
		expect(getUser30dVolume('vol-user', afterFirstExpiry).toFixed()).toBe('250000');
		expect(getUserFeeProfile('vol-user', afterFirstExpiry).tierName).toBe('Tier 1');

		// After second trade expires, volume drops to 0
		const afterAllExpiry = t0 + 5 * 24 * 60 * 60 * 1000 + VOLUME_WINDOW_MS;
		expect(getUser30dVolume('vol-user', afterAllExpiry).toFixed()).toBe('0');
	});

	test('deducts Tier 1 ($0) vs Tier 2 (>= $500,000) maker/taker fees, accumulates feeVault, and conserves collateral', async () => {
		await processEngineMessage({
			messageType: 'create_market',
			marketId: 'mkt-fee',
			symbol: 'BTC_USDC',
			feeds: TEST_FEEDS,
			loopbackId: 'lb-mkt',
		});
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-fee',
			indexPrice: '10000',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});

		await processEngineMessage({
			messageType: 'onramp',
			userId: 'maker-a',
			amount: '1000000',
			depositAmount: '1000000',
			loopbackId: 'lb-m',
		});
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'taker-b',
			amount: '1000000',
			depositAmount: '1000000',
			loopbackId: 'lb-t',
		});

		// Trade 1: 50 qty @ 10,000 = $500,000 notional at Tier 1 (0.02% maker = $100, 0.05% taker = $250)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'maker-a',
			orderId: 'order-m1',
			marketId: 'mkt-fee',
			side: 'sell',
			price: '10000',
			qty: '50',
			leverage: '10',
			loopbackId: 'lb-o1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'taker-b',
			orderId: 'order-t1',
			marketId: 'mkt-fee',
			side: 'buy',
			qty: '50',
			leverage: '10',
			loopbackId: 'lb-o2',
		});

		const fillsAfter1 = fillsByMarket.get('mkt-fee')!;
		expect(fillsAfter1).toHaveLength(1);
		expect(fillsAfter1[0]!.makerTier).toBe('Tier 1');
		expect(fillsAfter1[0]!.takerTier).toBe('Tier 1');
		expect(fillsAfter1[0]!.makerFee).toBe('100');
		expect(fillsAfter1[0]!.takerFee).toBe('250');

		// Both users now have $500,000 30d volume -> promoted to Tier 2 (0.019% maker / 0.045% taker)
		expect(getUserFeeProfile('maker-a').tierName).toBe('Tier 2');
		expect(getUserFeeProfile('taker-b').tierName).toBe('Tier 2');

		// Trade 2: 10 qty @ 10,000 = $100,000 notional at Tier 2 (0.019% maker = $19, 0.045% taker = $45)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'maker-a',
			orderId: 'order-m2',
			marketId: 'mkt-fee',
			side: 'sell',
			price: '10000',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-o3',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'taker-b',
			orderId: 'order-t2',
			marketId: 'mkt-fee',
			side: 'buy',
			qty: '10',
			leverage: '10',
			loopbackId: 'lb-o4',
		});

		const fillsAfter2 = fillsByMarket.get('mkt-fee')!;
		expect(fillsAfter2).toHaveLength(2);
		expect(fillsAfter2[1]!.makerTier).toBe('Tier 2');
		expect(fillsAfter2[1]!.takerTier).toBe('Tier 2');
		expect(fillsAfter2[1]!.makerFee).toBe('19');
		expect(fillsAfter2[1]!.takerFee).toBe('45');

		const vault = getFeeVaultSnapshot();
		expect(vault.totalMakerFees).toBe('119');
		expect(vault.totalTakerFees).toBe('295');
		expect(vault.totalTradingFees).toBe('414');
		expect(vault.totalBalance).toBe('414');
		expect(vault.totalFundingFees).toBe('0');
		expect(vault.totalLiquidationFees).toBe('0');
		expect(vault.byMarket['mkt-fee']?.tradingFees).toBe('414');

		// Total deposits = 2,000,000; zero realized PnL -> sum(user balances) + feeVault.totalBalance === 2,000,000
		let userBalanceSum = new Money(0);
		for (const bal of balances.values()) {
			userBalanceSum = userBalanceSum.plus(bal.available).plus(bal.locked);
		}
		expect(userBalanceSum.plus(vault.totalBalance).toFixed()).toBe('2000000');
	});

	test('applies VIP 5 0% maker fee and keeps resting GTC reserve safe even after 30d volume expiry', async () => {
		const book = {
			bids: new Map(),
			asks: new Map(),
			lastTradedPrice: -1,
			markPrice: '1000',
			indexPrice: '1000',
			isOracleHealthy: true,
			lastIndexUpdatedAt: Date.now(),
			lastLiveReceiptMs: Date.now(),
			fundingRate: '0',
			fundingPeriodHours: 1,
			biasSamples: [],
			marketId: 'mkt-vip',
			symbol: 'BTC_USDC',
		};
		orderbooks.push(book);

		const t0 = Date.now() - 10_000;
		recordUserTradeVolume('vip-maker', '250000000', t0);
		expect(getUserFeeProfile('vip-maker').tierName).toBe('VIP 5');
		expect(getUserFeeRates('vip-maker').restingOrderReserveFeeRate.toFixed()).toBe(
			'0.0002',
		);

		balances.set('vip-maker', { available: '100.2', locked: '0' });
		balances.set('tier1-taker', { available: '1000', locked: '0' });

		// Resting GTC order at VIP 5 reserves 100 margin + 0.2 fee reserve (Tier 1 maker floor)
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'vip-maker',
			orderId: 'order-vip-1',
			marketId: 'mkt-vip',
			side: 'sell',
			price: '1000',
			qty: '1',
			leverage: '10',
			loopbackId: 'lb-vip-1',
		});

		expect(balances.get('vip-maker')!.available).toBe('0');
		expect(balances.get('vip-maker')!.locked).toBe('100.2');

		// Simulate 30d volume expiry while GTC order was resting (dropping VIP 5 -> Tier 1)
		userVolumes.get('vip-maker')!.entries[0]!.timestamp =
			Date.now() - VOLUME_WINDOW_MS - 1000;
		expect(getUserFeeProfile('vip-maker').tierName).toBe('Tier 1');

		const matchRes = await matchMarketOrder(
			book,
			'buy',
			{
				userId: 'tier1-taker',
				originalOrderId: 'order-t-vip',
				qty: '1',
				filledQty: '0',
				leverage: '10',
			},
			balances.get('tier1-taker')!,
			'10',
			'ioc',
			getUserFeeRates('tier1-taker').takerFeeRate,
		);
		settleFills(book, matchRes.fills!);

		// Released 0.2 reserve covers Tier 1 maker fee (1000 * 0.0002 = 0.2) without going negative
		expect(balances.get('vip-maker')!.available).toBe('0');
		expect(balances.get('vip-maker')!.locked).toBe('100');
	});

	test('VIP 5 trader pays 0% maker fee and 0.015% taker fee on live fills', async () => {
		const book = {
			bids: new Map(),
			asks: new Map(),
			lastTradedPrice: -1,
			markPrice: '1000',
			indexPrice: '1000',
			isOracleHealthy: true,
			lastIndexUpdatedAt: Date.now(),
			lastLiveReceiptMs: Date.now(),
			fundingRate: '0',
			fundingPeriodHours: 1,
			biasSamples: [],
			marketId: 'mkt-vip5',
			symbol: 'BTC_USDC',
		};
		orderbooks.push(book);

		const now = Date.now();
		recordUserTradeVolume('vip5-maker', '250000000', now);
		recordUserTradeVolume('vip5-taker', '250000000', now);

		balances.set('vip5-maker', { available: '1000', locked: '0' });
		balances.set('vip5-taker', { available: '1000', locked: '0' });

		await matchLimitOrder(
			book,
			'sell',
			'1000',
			{
				userId: 'vip5-maker',
				originalOrderId: 'ord-m-vip5',
				qty: '1',
				filledQty: '0',
				leverage: '10',
				initialMargin: '100',
				remainingMargin: '100',
				initialFeeReserve: '0.2',
				remainingFeeReserve: '0.2',
			},
			'gtc',
		);
		balances.get('vip5-maker')!.available = '899.8';
		balances.get('vip5-maker')!.locked = '100.2';

		const res = await matchMarketOrder(
			book,
			'buy',
			{
				userId: 'vip5-taker',
				originalOrderId: 'ord-t-vip5',
				qty: '1',
				filledQty: '0',
				leverage: '10',
			},
			balances.get('vip5-taker')!,
			'10',
			'ioc',
			getUserFeeRates('vip5-taker').takerFeeRate,
		);
		settleFills(book, res.fills!);

		expect(res.fills![0]!.makerFee).toBe('0');
		expect(res.fills![0]!.takerFee).toBe('0.15'); // 1000 * 0.00015
		expect(res.fills![0]!.makerTier).toBe('VIP 5');
		expect(res.fills![0]!.takerTier).toBe('VIP 5');
		expect(balances.get('vip5-maker')!.available).toBe('900'); // 0.2 fee reserve released, 0 fee charged
		expect(balances.get('vip5-taker')!.available).toBe('899.85'); // 1000 - 100 margin - 0.15 fee
	});

	test('funding settlement deducts 0% funding fee and exposes 1.0% planned liquidation fee', () => {
		const book = {
			bids: new Map(),
			asks: new Map(),
			lastTradedPrice: -1,
			markPrice: '100',
			indexPrice: '100',
			isOracleHealthy: true,
			lastIndexUpdatedAt: Date.now(),
			lastLiveReceiptMs: Date.now(),
			fundingRate: '0.001',
			fundingPeriodHours: 1,
			biasSamples: [],
			marketId: 'mkt-fund',
			symbol: 'SOL_USDC',
		};
		orderbooks.push(book);

		balances.set('long-u', { available: '100', locked: '50' });
		balances.set('short-u', { available: '100', locked: '50' });
		positions.set('long-u:mkt-fund', {
			userId: 'long-u',
			marketId: 'mkt-fund',
			symbol: 'SOL_USDC',
			side: 'long',
			qty: '10',
			entryPrice: '100',
			margin: '50',
			leverage: '20',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});
		positions.set('short-u:mkt-fund', {
			userId: 'short-u',
			marketId: 'mkt-fund',
			symbol: 'SOL_USDC',
			side: 'short',
			qty: '10',
			entryPrice: '100',
			margin: '50',
			leverage: '20',
			realizedPnl: '0',
			cumulativeFunding: '0',
		});

		const settled = settleMarketFunding(
			book,
			new Money('0.001'),
			new Money('100'),
			Date.now(),
		);
		expect(settled.fundingFee).toBe('0');
		expect(settled.totalPaid).toBe('1');
		expect(settled.totalCredited).toBe('1');
		expect(getFeeVaultSnapshot().totalFundingFees).toBe('0');
		expect(getConfiguredLiquidationFeeRate().toFixed()).toBe('0.01');
		expect(getFeeScheduleResponse().fundingFeeRate).toBe('0');
		expect(getFeeScheduleResponse().liquidationFeeRate).toBe('0.01');
		expect(getFeeScheduleResponse().liquidationImplemented).toBe(true);
	});

	test('snapshot round-trips user 30d volume, fee tier, and feeVault state', async () => {
		const prevSnapVer = process.env.SNAPSHOT_VERSION;
		process.env.SNAPSHOT_VERSION = 'test-fee-snap-v1';

		try {
			const now = Date.now();
			recordUserTradeVolume('u-snap', '1200000', now);

			const profile = getUserFeeProfile('u-snap', now);
			expect(profile.tierName).toBe('Tier 3');
			expect(profile.volume30d).toBe('1200000');
			expect(profile.makerFeeRate).toBe('0.00018');
			expect(profile.takerFeeRate).toBe('0.00040');

			setLastProcessedId('1-0');
			await saveToSnapshots();

			resetFeeState();
			expect(getUserFeeProfile('u-snap').tierName).toBe('Tier 1');

			await restoreFromSnapshot();
			expect(getUserFeeProfile('u-snap').tierName).toBe('Tier 3');
			expect(getUser30dVolume('u-snap').toFixed()).toBe('1200000');
		} finally {
			if (prevSnapVer === undefined) {
				delete process.env.SNAPSHOT_VERSION;
			} else {
				process.env.SNAPSHOT_VERSION = prevSnapVer;
			}
			// Clean up snapshot test file directory if created under snapshot/data during test
			const snapDir = join(
				import.meta.dir,
				'../src/infrastructure/snapshot/data',
			);
			try {
				const { readdirSync } = await import('fs');
				for (const name of readdirSync(snapDir)) {
					if (name.startsWith('snapshot-')) {
						// leave existing or clean? Remove only if snapshot matches test version
						const raw = await Bun.file(join(snapDir, name)).text();
						if (raw.includes('test-fee-snap-v1')) {
							rmSync(join(snapDir, name), { force: true });
						}
					}
				}
			} catch {}
		}
	});
});
