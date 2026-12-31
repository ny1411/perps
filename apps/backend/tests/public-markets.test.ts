import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	mock,
	test,
} from 'bun:test';
import jwt from 'jsonwebtoken';
import { Prisma as RealPrisma } from '../../../packages/db/generated/prisma/client';

const prevJwtSecret = process.env.PUBLIC_JWT_SECRET;
const prevAdminSecret = process.env.ADMIN_SECRET;
process.env.PUBLIC_JWT_SECRET = 'test-public-markets-jwt-secret';
process.env.ADMIN_SECRET = 'test-public-markets-admin-secret';
process.env.SKIP_ENGINE_REPLY_LOOP = '1';

const mockMarketFindMany = mock(async (_args?: any) => [] as any[]);
const mockMarketFindFirst = mock(async (_args?: any) => null as any);
const mockQueryRawUnsafe = mock(async (_query: string, ..._values: unknown[]) => [] as any[]);
const mockExecuteRawUnsafe = mock(async (_query: string, ..._values: unknown[]) => 0);
const mockUserFindFirst = mock(async (_args?: any) => null as any);
const mockUserFindUnique = mock(async (_args?: any) => null as any);
const mockSendToEngineQueue = mock(async (msg: any) => {
	if (msg?.messageType === 'get_insurance_fund') {
		return {
			loopbackId: 'lb-if',
			status: 'accepted' as const,
			insuranceFund: {
				balance: '1000',
				highWaterMark: '1000',
				adlThresholdRatio: '0.5',
				totalTradingFeeInflows: '0',
				totalLiquidationFees: '0',
				totalBankruptcySurpluses: '0',
				totalBadDebtPaid: '0',
				totalAdlOffset: '0',
				adlTriggerCount: 0,
				liquidationCount: 0,
				vaultPositionCount: 0,
			},
		};
	}
	return {
		loopbackId: 'lb-1',
		status: 'accepted' as const,
	};
});

mock.module('db', () => ({
	prisma: {
		user: {
			create: mock(async () => ({})),
			findFirst: mockUserFindFirst,
			findUnique: mockUserFindUnique,
			update: mock(async () => ({})),
		},
		market: {
			findMany: mockMarketFindMany,
			create: mock(async () => ({})),
			findUnique: mock(async () => null),
			findFirst: mockMarketFindFirst,
		},
		$queryRawUnsafe: mockQueryRawUnsafe,
		$executeRawUnsafe: mockExecuteRawUnsafe,
	},
	Prisma: RealPrisma,
}));

mock.module('../src/infrastructure/redis/engineQueue/redisClient', () => ({
	BACKEND_CONSUMER_GROUP_ID: 'backend-test',
	client: { isReady: false },
	subscriber: Promise.resolve({}),
}));

mock.module(
	'../src/infrastructure/redis/engineQueue/sendToEngineQueue',
	() => ({
		sendToEngineQueue: mockSendToEngineQueue,
	}),
);

const { createApp } = await import('../src/app');
const { createMemoryRateLimitStore } =
	await import('../src/middleware/rateLimit');

describe('Public market catalog and protected trading routes', () => {
	let baseUrl = '';
	let server: ReturnType<ReturnType<typeof createApp>['listen']>;
	let userToken = '';

	beforeAll(async () => {
		const app = createApp({ rateLimitStore: createMemoryRateLimitStore() });
		await new Promise<void>((resolve) => {
			server = app.listen(0, '127.0.0.1', () => {
				const addr = server.address();
				if (addr && typeof addr !== 'string') {
					baseUrl = `http://127.0.0.1:${addr.port}`;
				}
				resolve();
			});
		});
		userToken = jwt.sign(
			{ userId: 'user-1' },
			process.env.PUBLIC_JWT_SECRET!,
		);
	});

	afterAll(async () => {
		if (prevJwtSecret === undefined) {
			delete process.env.PUBLIC_JWT_SECRET;
		} else {
			process.env.PUBLIC_JWT_SECRET = prevJwtSecret;
		}
		if (prevAdminSecret === undefined) {
			delete process.env.ADMIN_SECRET;
		} else {
			process.env.ADMIN_SECRET = prevAdminSecret;
		}
		await new Promise<void>((resolve, reject) => {
			server.close((error) => (error ? reject(error) : resolve()));
		});
	});

	afterEach(() => {
		process.env.PUBLIC_JWT_SECRET = 'test-public-markets-jwt-secret';
		process.env.ADMIN_SECRET = 'test-public-markets-admin-secret';
	});

	beforeEach(() => {
		process.env.PUBLIC_JWT_SECRET = 'test-public-markets-jwt-secret';
		process.env.ADMIN_SECRET = 'test-public-markets-admin-secret';
		mockMarketFindMany.mockReset();
		mockMarketFindMany.mockResolvedValue([]);
		mockMarketFindFirst.mockReset();
		mockMarketFindFirst.mockResolvedValue(null);
		mockQueryRawUnsafe.mockReset();
		mockQueryRawUnsafe.mockResolvedValue([]);
		mockExecuteRawUnsafe.mockReset();
		mockExecuteRawUnsafe.mockResolvedValue(0);
		mockUserFindFirst.mockReset();
		mockUserFindUnique.mockReset();
		mockSendToEngineQueue.mockClear();
	});

	test('GET /markets returns 200 with public market fields without authentication and omits sensitive feed data', async () => {
		mockMarketFindMany.mockResolvedValueOnce([
			{
				id: 'mkt-sol',
				slug: 'SOL-USDC',
				symbol: 'SOL_USDC',
				imageUrl: 'https://example.com/sol.png',
				feeds: [
					{
						exchange: 'binance',
						wssURL: 'wss://stream.binance.com:9443/ws',
						httpsURL: 'https://api.binance.com/api/v3/trades?symbol=SOLUSDC',
					},
				],
			},
			{
				id: 'mkt-btc',
				slug: 'BTC-USDC',
				symbol: 'BTC_USDC',
				imageUrl: 'https://example.com/btc.png',
			},
		]);

		mockQueryRawUnsafe.mockResolvedValueOnce([
			{
				market_id: 'mkt-sol',
				bucket: new Date('2026-12-30T10:00:00.000Z'),
				open: 50,
				close: 55,
				volume: 12,
			},
			{
				market_id: 'mkt-sol',
				bucket: new Date('2026-12-30T11:00:00.000Z'),
				open: 55,
				close: 60,
				volume: 8,
			},
		]);

		const res = await fetch(`${baseUrl}/markets`);
		const body = (await res.json()) as {
			status: string;
			markets: Array<Record<string, unknown>>;
		};

		expect(res.status).toBe(200);
		expect(res.headers.get('x-ratelimit-limit')).toBe('300');
		expect(res.headers.get('x-ratelimit-remaining')).not.toBeNull();
		expect(mockMarketFindMany).toHaveBeenCalledWith({
			select: {
				id: true,
				slug: true,
				symbol: true,
				imageUrl: true,
			},
		});
		expect(body).toEqual({
			status: 'success',
			markets: [
				{
					id: 'mkt-sol',
					slug: 'SOL-USDC',
					symbol: 'SOL_USDC',
					imageUrl: 'https://example.com/sol.png',
					priceHistory: [55, 60],
					change24h: 20,
					volume24h: 20,
				},
				{
					id: 'mkt-btc',
					slug: 'BTC-USDC',
					symbol: 'BTC_USDC',
					imageUrl: 'https://example.com/btc.png',
					priceHistory: [],
					change24h: null,
					volume24h: 0,
				},
			],
		});
		expect(body.markets[0]).not.toHaveProperty('feeds');
	});

	test('GET /markets returns sanitized 500 error on unexpected DB failure and maps Prisma errors', async () => {
		mockMarketFindMany.mockRejectedValueOnce(
			new Error('postgres://admin:secret@10.0.0.2:5432/perps'),
		);

		const errRes = await fetch(`${baseUrl}/markets`);
		const errBody = (await errRes.json()) as Record<string, unknown>;
		expect(errRes.status).toBe(500);
		expect(errBody).toEqual({
			status: 'error',
			message: 'Internal server error',
		});
		expect(errBody).not.toHaveProperty('error');

		mockMarketFindMany.mockRejectedValueOnce(
			new RealPrisma.PrismaClientKnownRequestError('auth failed', {
				code: 'P1000',
				clientVersion: '7.10.1',
			}),
		);
		const prismaRes = await fetch(`${baseUrl}/markets`);
		expect(prismaRes.status).toBe(503);
		expect(await prismaRes.json()).toEqual({
			status: 'error',
			message: 'Database authentication failed',
		});
	});

	test('GET /dashboard stays protected by authMiddleware while GET /risk/insurance-fund is public', async () => {
		const unauthDash = await fetch(`${baseUrl}/dashboard`);
		expect(unauthDash.status).toBe(401);

		mockMarketFindMany.mockResolvedValueOnce([
			{
				id: 'mkt-sol',
				slug: 'SOL-USDC',
				symbol: 'SOL_USDC',
				imageUrl: 'https://example.com/sol.png',
			},
		]);
		const authDash = await fetch(`${baseUrl}/dashboard`, {
			headers: { token: userToken },
		});
		expect(authDash.status).toBe(200);
		const dashBody = (await authDash.json()) as {
			status: string;
			markets: Array<Record<string, unknown>>;
		};
		expect(dashBody.status).toBe('success');
		expect(dashBody.markets).toHaveLength(1);

		const insRes = await fetch(`${baseUrl}/risk/insurance-fund`);
		expect(insRes.status).toBe(200);
	});

	test('private backend routes continue returning HTTP 401 without a valid JWT', async () => {
		const checks: Array<{ path: string; init?: RequestInit }> = [
			{ path: '/account' },
			{
				path: '/onramp',
				init: {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ amount: '100' }),
				},
			},
			{
				path: '/orders',
				init: {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						marketId: 'mkt-1',
						orderType: 'limit',
						side: 'buy',
						price: '100',
						qty: '1',
						leverage: '5',
					}),
				},
			},
			{
				path: '/orders',
				init: {
					method: 'DELETE',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ marketId: 'mkt-1', orderId: 'order-1' }),
				},
			},
			{ path: '/orders/open' },
			{ path: '/orders/open/mkt-1' },
			{ path: '/positions/open' },
			{ path: '/positions/open/mkt-1' },
			{ path: '/risk/liquidations' },
			{ path: '/auth/me' },
			{
				path: '/admin/market',
				init: {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						'x-admin-key': process.env.ADMIN_SECRET!,
					},
					body: JSON.stringify({}),
				},
			},
			{
				path: '/admin/market/mkt-1/retry',
				init: {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						'x-admin-key': process.env.ADMIN_SECRET!,
					},
					body: JSON.stringify({}),
				},
			},
			{
				path: '/admin/markets/launch',
				init: {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						'x-admin-key': process.env.ADMIN_SECRET!,
					},
					body: JSON.stringify({ marketId: 'mkt-1' }),
				},
			},
		];

		for (const check of checks) {
			const res = await fetch(`${baseUrl}${check.path}`, check.init);
			expect(res.status).toBe(401);
		}
	});

	test('GET /markets/:marketId/trades and /candles serve public history with validation', async () => {
		const missingRes = await fetch(`${baseUrl}/markets/missing-mkt/trades`);
		expect(missingRes.status).toBe(404);

		const badLimit = await fetch(`${baseUrl}/markets/mkt-sol/trades?limit=0`);
		expect(badLimit.status).toBe(400);

		const badTf = await fetch(`${baseUrl}/markets/mkt-sol/candles?timeframe=2m`);
		expect(badTf.status).toBe(400);

		const unsupported1s = await fetch(
			`${baseUrl}/markets/mkt-sol/candles?timeframe=1s`,
		);
		expect(unsupported1s.status).toBe(400);

		mockMarketFindFirst.mockResolvedValueOnce({ id: 'mkt-sol' });
		mockQueryRawUnsafe.mockResolvedValueOnce([
			{
				id: 'fill-1',
				market_id: 'mkt-sol',
				symbol: 'SOL_USDC',
				price: 58.66,
				size: 2.5,
				side: 'buy',
				time: new Date('2026-12-30T18:20:00.000Z'),
			},
		]);

		const tradesRes = await fetch(`${baseUrl}/markets/SOL-USDC/trades?limit=500`);
		expect(tradesRes.status).toBe(200);
		const tradesBody = (await tradesRes.json()) as {
			status: string;
			trades: Array<Record<string, unknown>>;
		};
		expect(tradesBody.status).toBe('success');
		expect(tradesBody.trades).toEqual([
			{
				id: 'fill-1',
				marketId: 'mkt-sol',
				symbol: 'SOL_USDC',
				price: 58.66,
				size: 2.5,
				side: 'buy',
				time: '2026-12-30T18:20:00.000Z',
			},
		]);
		expect(tradesBody.trades[0]).not.toHaveProperty('makerId');
		expect(tradesBody.trades[0]).not.toHaveProperty('takerId');
		expect(tradesBody.trades[0]).not.toHaveProperty('makerOrderId');
		expect(tradesBody.trades[0]).not.toHaveProperty('takerOrderId');
		expect(mockQueryRawUnsafe.mock.calls[0]?.[2]).toBe(200);

		mockMarketFindFirst.mockResolvedValueOnce({ id: 'mkt-sol' });
		mockQueryRawUnsafe.mockResolvedValueOnce([
			{
				time: 1798654800,
				open: 58.6,
				high: 58.7,
				low: 58.5,
				close: 58.66,
				volume: 2.5,
			},
		]);
		const candlesRes = await fetch(
			`${baseUrl}/markets/mkt-sol/candles?timeframe=1m&limit=100`,
		);
		expect(candlesRes.status).toBe(200);
		expect(await candlesRes.json()).toEqual({
			status: 'success',
			timeframe: '1m',
			candles: [
				{
					time: 1798654800,
					open: 58.6,
					high: 58.7,
					low: 58.5,
					close: 58.66,
					volume: 2.5,
				},
			],
		});

		// Verify 5m+ candles query without a 30-day minimum window
		mockMarketFindFirst.mockResolvedValueOnce({ id: 'mkt-sol' });
		mockQueryRawUnsafe.mockResolvedValueOnce([]);
		const candles5mRes = await fetch(
			`${baseUrl}/markets/mkt-sol/candles?timeframe=5m&limit=100`,
		);
		expect(candles5mRes.status).toBe(200);
		const lastCandleQueryCall =
			mockQueryRawUnsafe.mock.calls[mockQueryRawUnsafe.mock.calls.length - 1];
		expect(String(lastCandleQueryCall?.[0])).toContain('mark_candles_5m');
		expect(lastCandleQueryCall).toHaveLength(4);
	});
});
