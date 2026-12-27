import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { EXCHANGE_SPOT_ADAPTERS } from '../../ws/src/adapters';
import { calculatePriceIndex } from '../../ws/src/priceIndex';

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
const { resetFeeState } = await import('../src/domain/fees');
const {
	INSURANCE_FUND_USER_ID,
	balances,
	fillsByMarket,
	getPositionKey,
	orderbooks,
	positions,
} = await import('../src/domain/orderbook');
const { resetFundingRiskHandlers } = await import(
	'../src/domain/risk/fundingHooks'
);
const {
	getInsuranceFundSnapshot,
	getLiquidationHistory,
} = await import('../src/domain/risk/insuranceFund');
const { calculatePositionRiskMetrics } = await import(
	'../src/domain/risk/liquidation'
);
const { Money } = await import('../src/utils/money');

type RawTradeSeries = {
	exchange: 'binance' | 'backpack';
	prices: string[];
};

async function fetchLiveSpotTradeSeries(): Promise<{
	binanceBtcPrices: string[];
	backpackSolPrices: string[];
}> {
	const [binanceRes, backpackRes] = await Promise.all([
		fetch('https://api.binance.com/api/v3/trades?symbol=BTCUSDT&limit=10'),
		fetch('https://api.backpack.exchange/api/v1/trades?symbol=SOL_USDC&limit=10'),
	]);

	if (!binanceRes.ok || !backpackRes.ok) {
		throw new Error(
			`Live spot API unavailable: binance=${binanceRes.status}, backpack=${backpackRes.status}`,
		);
	}

	const binanceRaw = (await binanceRes.json()) as Array<{ price: string }>;
	const backpackRaw = (await backpackRes.json()) as Array<{ price: string }>;

	const binanceBtcPrices = binanceRaw
		.map((t) => EXCHANGE_SPOT_ADAPTERS.binance.parseHttpLastTradePrice([t]))
		.filter((p): p is string => p !== null);
	const backpackSolPrices = backpackRaw
		.map((t) => EXCHANGE_SPOT_ADAPTERS.backpack.parseHttpLastTradePrice([t]))
		.filter((p): p is string => p !== null);

	if (binanceBtcPrices.length === 0 || backpackSolPrices.length === 0) {
		throw new Error('Parsed zero live spot trade prices');
	}

	return { binanceBtcPrices, backpackSolPrices };
}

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

const isCi = process.env.CI === 'true' || process.env.CI === '1';
const skipLiveFeedInCi = isCi && process.env.RUN_LIVE_FEED_TESTS !== '1';

describe('Real exchange feed integration: Binance + Backpack -> apps/ws index -> Engine Liquidation + Insurance + ADL', () => {
	beforeEach(() => {
		resetAll();
	});

	afterAll(() => {
		resetAll();
	});

	test.skipIf(skipLiveFeedInCi)(
		'consumes live Binance BTCUSDT & Backpack SOL_USDC trades through apps/ws priceIndex into engine liquidation & ADL pipeline',
		async () => {
		const { binanceBtcPrices, backpackSolPrices } =
			await fetchLiveSpotTradeSeries();

		const latestBtc = binanceBtcPrices[binanceBtcPrices.length - 1]!;
		const latestSol = backpackSolPrices[0]!; // Backpack returns newest-first

		const liveFeeds = [
			{
				exchange: 'binance' as const,
				weight: 60,
				httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
				wssURL: 'wss://stream.binance.com:9443/ws',
			},
			{
				exchange: 'backpack' as const,
				weight: 40,
				httpsURL: 'https://api.backpack.exchange/api/v1/trades?symbol=SOL_USDC',
				wssURL: 'wss://ws.backpack.exchange/',
			},
		];

		// Compute real BTC & SOL index ticks via apps/ws calculatePriceIndex
		const t0 = Date.now();
		const btcIndexTick = calculatePriceIndex(
			[
				{
					exchange: 'binance',
					weight: 100,
					lastTradePrice: latestBtc,
					lastUpdatedAt: t0,
					wsConnected: true,
				},
			],
			t0,
		);
		const solIndexTick = calculatePriceIndex(
			[
				{
					exchange: 'backpack',
					weight: 100,
					lastTradePrice: latestSol,
					lastUpdatedAt: t0,
					wsConnected: true,
				},
			],
			t0,
		);
		expect(btcIndexTick.ok).toBe(true);
		expect(solIndexTick.ok).toBe(true);
		if (!btcIndexTick.ok || !solIndexTick.ok) return;

		await processEngineMessage({
			messageType: 'create_market',
			marketId: 'mkt-sol-live',
			symbol: 'SOL_USDC',
			feeds: liveFeeds,
			loopbackId: 'lb-sol-create',
		});

		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-sol-live',
			indexPrice: solIndexTick.indexPrice,
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: new Date(t0).toISOString(),
			loopbackId: '',
		});

		// Fund real users using live SOL price scale
		const liveSolPrice = new Money(solIndexTick.indexPrice);
		const qty = '10';
		const positionNotional = liveSolPrice.times(qty);
		const lev50Margin = positionNotional.div('50');
		const takerFee = positionNotional.times('0.0005');
		const exactLongDeposit = lev50Margin.plus(takerFee).toDecimalPlaces(20, Money.ROUND_UP);

		await processEngineMessage({
			messageType: 'onramp',
			userId: 'live-mm',
			amount: '100000',
			depositAmount: '100000',
			loopbackId: 'lb-mm',
		});
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'live-trader',
			amount: exactLongDeposit.toFixed(),
			depositAmount: exactLongDeposit.toFixed(),
			loopbackId: 'lb-tr',
		});

		// Open real leveraged position at live Backpack SOL_USDC price
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'live-mm',
			orderId: 'live-sell-1',
			marketId: 'mkt-sol-live',
			side: 'sell',
			price: liveSolPrice.toFixed(),
			qty,
			leverage: '10',
			loopbackId: 'lb-o1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'live-trader',
			orderId: 'live-buy-1',
			marketId: 'mkt-sol-live',
			side: 'buy',
			qty,
			leverage: '50',
			loopbackId: 'lb-o2',
		});

		const openPos = positions.get(
			getPositionKey('live-trader', 'mkt-sol-live'),
		)!;
		expect(openPos).toBeDefined();

		// Calculate exact empirical Hyperliquid liquidation & bankruptcy prices on the real live position
		const riskMetrics = calculatePositionRiskMetrics(openPos, liveSolPrice);
		expect(riskMetrics.liquidationPrice.lt(liveSolPrice)).toBe(true);
		expect(riskMetrics.bankruptcyPrice.lt(riskMetrics.liquidationPrice)).toBe(
			true,
		);

		// Replay real historical/fetched price ticks across the market first (remaining healthy)
		let tickMs = t0 + 1000;
		for (const realTickPrice of backpackSolPrices.slice(0, 5)) {
			const idx = calculatePriceIndex(
				[
					{
						exchange: 'backpack',
						weight: 100,
						lastTradePrice: realTickPrice,
						lastUpdatedAt: tickMs,
						wsConnected: true,
					},
				],
				tickMs,
			);
			if (idx.ok) {
				await processEngineMessage({
					messageType: 'market_update',
					marketId: 'mkt-sol-live',
					indexPrice: idx.indexPrice,
					isOracleHealthy: true,
					activeFeedCount: 1,
					updatedAt: new Date(tickMs).toISOString(),
					loopbackId: '',
				});
			}
			tickMs += 1000;
		}

		// Now simulate a 4% live market shock below bankruptcy price -> triggers liquidation -> Insurance Fund -> ADL
		// (since Insurance Fund only holds tiny fees from 1 trade, < 50% / depleted for 4% move!)
		const shockPrice = liveSolPrice.times('0.96').toDecimalPlaces(8, Money.ROUND_DOWN);
		publishedBackend.length = 0;

		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-sol-live',
			indexPrice: shockPrice.toFixed(),
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: new Date(tickMs).toISOString(),
			loopbackId: '',
		});

		// Position closed cleanly, ADL executed against live-mm at bankruptcy price, and DB sync emitted
		expect(
			positions.get(getPositionKey('live-trader', 'mkt-sol-live')),
		).toBeUndefined();
		expect(
			positions.get(getPositionKey('live-mm', 'mkt-sol-live')),
		).toBeUndefined();

		const ifSnap = getInsuranceFundSnapshot();
		expect(ifSnap.liquidationCount).toBe(1);
		expect(ifSnap.adlTriggerCount).toBe(1);

		const records = getLiquidationHistory({ marketId: 'mkt-sol-live' });
		expect(records).toHaveLength(1);
		expect(records[0]!.adlMatches[0]!.userId).toBe('live-mm');

		// Verify DB balanceUpdates emitted to 'to-backend' for both liquidated trader & ADLed counterparty
		const syncEvent = publishedBackend.find(
			(m) => m.payload.status === 'accepted' && m.payload.balanceUpdates,
		);
		expect(syncEvent).toBeDefined();
		const updates = JSON.parse(syncEvent!.payload.balanceUpdates!);
		expect(updates['live-trader']).toBeDefined();
		expect(updates['live-mm']).toBeDefined();

		// Collateral conservation check against real deposits
		const totalDeposits = new Money('100000').plus(exactLongDeposit);
		let actualSum = new Money(ifSnap.balance);
		for (const [uid, b] of balances.entries()) {
			if (uid === INSURANCE_FUND_USER_ID) continue;
			actualSum = actualSum.plus(b.available).plus(b.locked);
		}
		expect(actualSum.minus(totalDeposits).abs().lt('1e-18')).toBe(true);
	}, 20_000);
});
