import { beforeEach, describe, expect, mock, test } from 'bun:test';

const publishedClientWs: Array<{ stream: string; payload: Record<string, string> }> = [];
const publishedBackend: Array<{ stream: string; payload: Record<string, string> }> = [];

mock.module('../src/infrastructure/redis/client', () => ({
	client: {},
	publisher: {
		xAdd: async (stream: string, _id: string, payload: Record<string, string>) => {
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
const {
	balances,
	fillsByMarket,
	getPositionKey,
	orderbooks,
	positions,
} = await import('../src/domain/orderbook');
const { Money } = await import('../src/utils/money');

function resetAll() {
	publishedClientWs.length = 0;
	publishedBackend.length = 0;
	orderbooks.length = 0;
	balances.clear();
	positions.clear();
	fillsByMarket.clear();
}

const TEST_FEEDS = [
	{
		exchange: 'binance' as const,
		weight: 60,
		httpsURL: 'https://api.binance.com/api/v3/trades?symbol=SOLUSDC',
		wssURL: 'wss://stream.binance.com:9443/ws',
	},
	{
		exchange: 'backpack' as const,
		weight: 40,
		httpsURL: 'https://api.backpack.exchange/api/v1/trades?symbol=SOL_USDC',
		wssURL: 'wss://ws.backpack.exchange/',
	},
];

describe('Engine commands: limit close at 0 available and onramp preservation', () => {
	beforeEach(() => {
		resetAll();
	});

	test('allows closing a position with a limit order when available balance is 0 and rejects stacked close', async () => {
		await processEngineMessage({
			messageType: 'create_market',
			marketId: 'mkt-1',
			symbol: 'SOL_USDC',
			feeds: TEST_FEEDS,
			loopbackId: 'lb-mkt',
		});
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-1',
			indexPrice: '100',
			isOracleHealthy: true,
			activeFeedCount: 2,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});

		await processEngineMessage({
			messageType: 'onramp',
			userId: 'maker',
			amount: '100',
			loopbackId: 'lb-m',
		});
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'taker',
			amount: '10.05', // exact margin + fee for 1 @ 100 @ 10x
			loopbackId: 'lb-t',
		});

		// Maker rests ask 1 @ 100
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'maker',
			orderId: 'order-m1',
			marketId: 'mkt-1',
			side: 'sell',
			price: '100',
			qty: '1',
			leverage: '10',
			loopbackId: 'lb-1',
		});

		// Taker buys 1 @ 100 -> uses entire 10.05, leaving available = 0, locked = 10
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'ioc',
			userId: 'taker',
			orderId: 'order-t1',
			marketId: 'mkt-1',
			side: 'buy',
			price: '100',
			qty: '1',
			leverage: '10',
			loopbackId: 'lb-2',
		});

		expect(balances.get('taker')!.available).toBe('0');
		expect(balances.get('taker')!.locked).toBe('10');
		expect(positions.get(getPositionKey('taker', 'mkt-1'))!.qty).toBe('1');

		// Taker places GTC limit sell 1 @ 120 to close with available === '0' -> accepted!
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'taker',
			orderId: 'order-t-close-1',
			marketId: 'mkt-1',
			side: 'sell',
			price: '120',
			qty: '1',
			leverage: '10',
			loopbackId: 'lb-close-1',
		});
		expect(publishedBackend[0]!.payload.status).toBe('accepted');
		expect(orderbooks[0]!.asks.get('120')!.availableQty).toBe('1');

		// Attempting a 2nd GTC limit sell while available === '0' must be rejected (no double-closing)
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'taker',
			orderId: 'order-t-close-2',
			marketId: 'mkt-1',
			side: 'sell',
			price: '115',
			qty: '1',
			leverage: '10',
			loopbackId: 'lb-close-2',
		});
		expect(publishedBackend[0]!.payload.status).toBe('rejected');

		// Maker buys the resting close at 120 -> taker closes with +20 PnL - 0.024 maker fee
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'ioc',
			userId: 'maker',
			orderId: 'order-m2',
			marketId: 'mkt-1',
			side: 'buy',
			price: '120',
			qty: '1',
			leverage: '10',
			loopbackId: 'lb-3',
		});

		expect(positions.get(getPositionKey('taker', 'mkt-1'))).toBeUndefined();
		expect(balances.get('taker')!.locked).toBe('0');
		// 10 released margin + 20 PnL - (120 * 1 * 0.0002 = 0.024) = 29.976
		expect(new Money(balances.get('taker')!.available).toFixed()).toBe('29.976');
	});

	test('onramp depositAmount preserves live settled PnL and omits overwrite on launch seed', async () => {
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'u-1',
			amount: '100',
			depositAmount: '100',
			loopbackId: 'lb-1',
		});

		// Simulate settled profit inside engine (+50)
		balances.get('u-1')!.available = '150';

		// Deposit +25 with stale DB amount = 125 -> engine must add depositAmount (+25 -> 175)
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'u-1',
			amount: '125',
			depositAmount: '25',
			loopbackId: 'lb-2',
		});

		expect(balances.get('u-1')!.available).toBe('175');
		expect(JSON.parse(publishedBackend[0]!.payload.balanceUpdates!)).toEqual({
			'u-1': '175',
		});

		// Launch-style seeding without depositAmount must not clobber existing live balance
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'u-1',
			amount: '100',
			loopbackId: 'lb-3',
		});
		expect(balances.get('u-1')!.available).toBe('175');
	});

	test('market_update ignores invalid or empty indexPrice and freezes engine', async () => {
		await processEngineMessage({
			messageType: 'create_market',
			marketId: 'mkt-1',
			symbol: 'SOL_USDC',
			feeds: TEST_FEEDS,
			loopbackId: 'lb-1',
		});

		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-1',
			indexPrice: '105.5',
			isOracleHealthy: true,
			activeFeedCount: 2,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});
		expect(orderbooks[0]!.indexPrice).toBe('105.5');
		expect(orderbooks[0]!.markPrice).toBe('105.5');
		expect(orderbooks[0]!.isOracleHealthy).toBe(true);

		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-1',
			indexPrice: '',
			isOracleHealthy: false,
			activeFeedCount: 0,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});
		expect(orderbooks[0]!.indexPrice).toBe('105.5');
		expect(orderbooks[0]!.markPrice).toBe('105.5');
		expect(orderbooks[0]!.isOracleHealthy).toBe(false);
	});

	test('global engine freeze rejects orders across all markets when any market feed is missing or down, and allows cancel_order', async () => {
		await processEngineMessage({
			messageType: 'create_market',
			marketId: 'mkt-btc',
			symbol: 'BTC_USDC',
			feeds: TEST_FEEDS,
			loopbackId: 'lb-btc',
		});
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'trader-1',
			amount: '10000',
			depositAmount: '10000',
			loopbackId: 'lb-onramp',
		});

		// Market is unseeded -> order rejected
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'trader-1',
			orderId: 'ord-1',
			marketId: 'mkt-btc',
			side: 'buy',
			price: '60000',
			qty: '0.01',
			leverage: '10',
			loopbackId: 'lb-ord-1',
		});
		expect(publishedBackend[0]!.payload.status).toBe('rejected');

		// Seed BTC -> accepted
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-btc',
			indexPrice: '60000',
			isOracleHealthy: true,
			activeFeedCount: 2,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'trader-1',
			orderId: 'ord-2',
			marketId: 'mkt-btc',
			side: 'buy',
			price: '60000',
			qty: '0.01',
			leverage: '10',
			loopbackId: 'lb-ord-2',
		});
		expect(publishedBackend[0]!.payload.status).toBe('accepted');

		// Mark oracle down -> rejects new orders across the engine while cancels keep working
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-btc',
			indexPrice: '',
			isOracleHealthy: false,
			activeFeedCount: 0,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'trader-1',
			orderId: 'ord-3',
			marketId: 'mkt-btc',
			side: 'buy',
			price: '59900',
			qty: '0.01',
			leverage: '10',
			loopbackId: 'lb-ord-3',
		});
		expect(publishedBackend[0]!.payload.status).toBe('rejected');

		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'cancel_order',
			marketId: 'mkt-btc',
			orderId: 'ord-2',
			userId: 'trader-1',
			loopbackId: 'lb-cancel',
		});
		expect(publishedBackend[0]!.payload.status).toBe('accepted');

		// Feed recovers -> orders resume
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-btc',
			indexPrice: '60100',
			isOracleHealthy: true,
			activeFeedCount: 1,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});
		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'trader-1',
			orderId: 'ord-4',
			marketId: 'mkt-btc',
			side: 'buy',
			price: '60000',
			qty: '0.01',
			leverage: '10',
			loopbackId: 'lb-ord-4',
		});
		expect(publishedBackend[0]!.payload.status).toBe('accepted');
	});

	test('get_open_orders returns resting bids and asks scoped to user and optional marketId', async () => {
		await processEngineMessage({
			messageType: 'create_market',
			marketId: 'mkt-sol',
			symbol: 'SOL_USDC',
			feeds: TEST_FEEDS,
			loopbackId: 'lb-sol',
		});
		await processEngineMessage({
			messageType: 'create_market',
			marketId: 'mkt-btc',
			symbol: 'BTC_USDC',
			feeds: TEST_FEEDS,
			loopbackId: 'lb-btc',
		});
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-sol',
			indexPrice: '100',
			isOracleHealthy: true,
			activeFeedCount: 2,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});
		await processEngineMessage({
			messageType: 'market_update',
			marketId: 'mkt-btc',
			indexPrice: '60000',
			isOracleHealthy: true,
			activeFeedCount: 2,
			updatedAt: new Date().toISOString(),
			loopbackId: '',
		});
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'bot-buyer',
			amount: '100000',
			loopbackId: 'lb-ob-1',
		});
		await processEngineMessage({
			messageType: 'onramp',
			userId: 'bot-seller',
			amount: '100000',
			loopbackId: 'lb-ob-2',
		});

		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'bot-buyer',
			orderId: 'order-b1',
			marketId: 'mkt-sol',
			side: 'buy',
			price: '99',
			qty: '4',
			leverage: '5',
			loopbackId: 'lb-b1',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'bot-buyer',
			orderId: 'order-b2',
			marketId: 'mkt-btc',
			side: 'buy',
			price: '59900',
			qty: '0.1',
			leverage: '5',
			loopbackId: 'lb-b2',
		});
		await processEngineMessage({
			messageType: 'create_order',
			type: 'limit',
			time_in_force: 'gtc',
			userId: 'bot-seller',
			orderId: 'order-s1',
			marketId: 'mkt-sol',
			side: 'sell',
			price: '101',
			qty: '3',
			leverage: '5',
			loopbackId: 'lb-s1',
		});

		// Partially fill order-b1 using bot-seller market order
		await processEngineMessage({
			messageType: 'create_order',
			type: 'market',
			time_in_force: 'ioc',
			userId: 'bot-seller',
			orderId: 'order-s-take',
			marketId: 'mkt-sol',
			side: 'sell',
			qty: '1.5',
			leverage: '5',
			loopbackId: 'lb-s-take',
		});

		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'get_open_orders',
			userId: 'bot-buyer',
			loopbackId: 'lb-open-all',
		});
		expect(publishedBackend).toHaveLength(1);
		expect(publishedBackend[0]!.payload.status).toBe('accepted');
		const allBuyerOrders = JSON.parse(
			publishedBackend[0]!.payload.openOrders!,
		);
		expect(allBuyerOrders).toEqual([
			{
				orderId: 'order-b1',
				marketId: 'mkt-sol',
				symbol: 'SOL_USDC',
				side: 'buy',
				price: '99',
				qty: '4',
				filledQty: '1.5',
				remainingQty: '2.5',
				leverage: '5',
				status: 'PartiallyFilled',
			},
			{
				orderId: 'order-b2',
				marketId: 'mkt-btc',
				symbol: 'BTC_USDC',
				side: 'buy',
				price: '59900',
				qty: '0.1',
				filledQty: '0',
				remainingQty: '0.1',
				leverage: '5',
				status: 'Open',
			},
		]);

		publishedBackend.length = 0;
		await processEngineMessage({
			messageType: 'get_open_orders',
			userId: 'bot-buyer',
			marketId: 'mkt-sol',
			loopbackId: 'lb-open-sol',
		});
		const solBuyerOrders = JSON.parse(
			publishedBackend[0]!.payload.openOrders!,
		);
		expect(solBuyerOrders).toHaveLength(1);
		expect(solBuyerOrders[0]!.orderId).toBe('order-b1');
	});
});
