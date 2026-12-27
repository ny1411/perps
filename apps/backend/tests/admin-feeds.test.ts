import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	mock,
	test,
} from 'bun:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import { validateMarketFeeds } from 'commons';
import { Prisma as RealPrisma } from '../../../packages/db/generated/prisma/client';

if (!process.env.ADMIN_SECRET?.trim()) {
	process.env.ADMIN_SECRET = 'unit-admin-secret';
}
if (!process.env.PUBLIC_JWT_SECRET?.trim()) {
	process.env.PUBLIC_JWT_SECRET = 'unit-admin-jwt-secret';
}

const mockMarketCreate = mock(async (_args: any) => ({
	id: 'market-1',
	slug: 'btc-usdc',
	symbol: 'BTC_USDC',
	imageUrl: 'https://example.com/btc.png',
	feeds: [],
}));
const mockMarketFindUnique = mock(async (_args: any) => null as any);
const mockMarketFindFirst = mock(async (_args: any) => null as any);
const mockUserFindMany = mock(async (_args: any) => [] as any[]);
const mockUserFindUnique = mock(async (_args: any) => ({
	id: 'admin-1',
	isAdmin: true,
}) as any);
const mockSendToEngineQueue = mock(async (_msg: any) => ({
	loopbackId: 'lb-1',
	status: 'accepted' as const,
}));

mock.module('db', () => ({
	prisma: {
		market: {
			create: mockMarketCreate,
			findUnique: mockMarketFindUnique,
			findFirst: mockMarketFindFirst,
		},
		user: {
			findMany: mockUserFindMany,
			findUnique: mockUserFindUnique,
		},
	},
	Prisma: RealPrisma,
}));

mock.module(
	'../src/infrastructure/redis/engineQueue/sendToEngineQueue',
	() => ({
		sendToEngineQueue: mockSendToEngineQueue,
	}),
);

const { adminRoute } = await import('../src/routes/admin');

const validFeeds = [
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

describe('Exchange registry validation', () => {
	test('accepts paired Binance + Backpack spot feeds summing strictly to 100', () => {
		const result = validateMarketFeeds(validFeeds);
		expect(result.ok).toBe(true);
	});

	test('rejects HTTP/WS exchange mismatches and futures URLs', () => {
		const crossExchange = validateMarketFeeds([
			{
				exchange: 'binance',
				weight: 60,
				httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
				wssURL: 'wss://ws.backpack.exchange/',
			},
			validFeeds[1],
		]);
		expect(crossExchange.ok).toBe(false);

		const spotFuturesMix = validateMarketFeeds([
			{
				exchange: 'binance',
				weight: 100,
				httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
				wssURL: 'wss://fstream.binance.com/ws',
			},
		]);
		expect(spotFuturesMix.ok).toBe(false);

		const wsSymbolMismatch = validateMarketFeeds([
			{
				exchange: 'binance',
				weight: 100,
				httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
				wssURL: 'wss://stream.binance.com:9443/ws/ethusdt@trade',
			},
		]);
		expect(wsSymbolMismatch.ok).toBe(false);
	});

	test('enforces sum of weights strictly equal to 100 and rejects duplicate exchanges', () => {
		expect(
			validateMarketFeeds([
				{ ...validFeeds[0], weight: 60 },
				{ ...validFeeds[1], weight: 39 },
			]).ok,
		).toBe(false);

		expect(
			validateMarketFeeds([
				{ ...validFeeds[0], weight: 50 },
				{ ...validFeeds[0], weight: 50 },
			]).ok,
		).toBe(false);
	});
});

describe('Admin market routes with multi-exchange feeds', () => {
	let server: ReturnType<express.Express['listen']>;
	let baseUrl = '';
	let adminToken = '';

	beforeAll(async () => {
		if (!process.env.ADMIN_SECRET?.trim()) {
			process.env.ADMIN_SECRET = 'unit-admin-secret';
		}
		if (!process.env.PUBLIC_JWT_SECRET?.trim()) {
			process.env.PUBLIC_JWT_SECRET = 'unit-admin-jwt-secret';
		}
		adminToken = jwt.sign(
			{ userId: 'admin-1' },
			process.env.PUBLIC_JWT_SECRET!,
		);
		const app = express();
		app.use(express.json());
		app.use('/admin', adminRoute);
		server = app.listen(0);
		await new Promise<void>((resolve) => server.once('listening', resolve));
		const addr = server.address();
		if (!addr || typeof addr === 'string') throw new Error('No port');
		baseUrl = `http://127.0.0.1:${addr.port}`;
	});

	afterAll(async () => {
		await new Promise<void>((resolve, reject) =>
			server.close((err) => (err ? reject(err) : resolve())),
		);
	});

	beforeEach(() => {
		if (!process.env.ADMIN_SECRET?.trim()) {
			process.env.ADMIN_SECRET = 'unit-admin-secret';
		}
		if (!process.env.PUBLIC_JWT_SECRET?.trim()) {
			process.env.PUBLIC_JWT_SECRET = 'unit-admin-jwt-secret';
		}
		adminToken = jwt.sign(
			{ userId: 'admin-1' },
			process.env.PUBLIC_JWT_SECRET!,
		);
		mockMarketCreate.mockClear();
		mockMarketFindUnique.mockReset();
		mockMarketFindFirst.mockReset();
		mockUserFindMany.mockReset();
		mockUserFindUnique.mockReset();
		mockUserFindUnique.mockResolvedValue({ id: 'admin-1', isAdmin: true });
		mockSendToEngineQueue.mockReset();
		mockSendToEngineQueue.mockResolvedValue({
			loopbackId: 'lb-1',
			status: 'accepted',
		});
	});

	test('POST /admin/market rejects mismatched URLs and weight sums != 100', async () => {
		const res = await fetch(`${baseUrl}/admin/market`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				token: adminToken,
				'x-admin-key': process.env.ADMIN_SECRET!,
			},
			body: JSON.stringify({
				slug: 'BTC-USDC',
				symbol: 'BTC_USDC',
				imageUrl: 'https://example.com/btc.png',
				feeds: [
					{
						exchange: 'binance',
						weight: 50,
						httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
						wssURL: 'wss://ws.backpack.exchange/',
					},
					{
						exchange: 'backpack',
						weight: 50,
						httpsURL:
							'https://api.backpack.exchange/api/v1/trades?symbol=BTC_USDC',
						wssURL: 'wss://ws.backpack.exchange/',
					},
				],
			}),
		});

		expect(res.status).toBe(400);
		expect(mockMarketCreate).not.toHaveBeenCalled();
		expect(mockSendToEngineQueue).not.toHaveBeenCalled();
	});

	test('POST /admin/market saves Market + MarketFeed rows and dispatches create_market with feeds', async () => {
		const res = await fetch(`${baseUrl}/admin/market`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				token: adminToken,
				'x-admin-key': process.env.ADMIN_SECRET!,
			},
			body: JSON.stringify({
				slug: 'BTC-USDC',
				symbol: 'BTC_USDC',
				imageUrl: 'https://example.com/btc.png',
				feeds: validFeeds,
			}),
		});
		const body = (await res.json()) as { marketId?: string };

		expect(res.status).toBe(201);
		expect(body.marketId).toBe('market-1');
		expect(mockMarketCreate).toHaveBeenCalledTimes(1);
		expect(mockSendToEngineQueue).toHaveBeenCalledWith({
			messageType: 'create_market',
			marketId: 'market-1',
			symbol: 'BTC_USDC',
			feeds: validFeeds,
		});
	});

	test('POST /admin/market/:marketId/retry forwards stored feeds to engine', async () => {
		mockMarketFindUnique.mockResolvedValueOnce({
			id: 'market-1',
			symbol: 'BTC_USDC',
			feeds: validFeeds,
		});

		const res = await fetch(`${baseUrl}/admin/market/market-1/retry`, {
			method: 'POST',
			headers: {
				token: adminToken,
				'x-admin-key': process.env.ADMIN_SECRET!,
			},
		});
		expect(res.status).toBe(200);
		expect(mockSendToEngineQueue).toHaveBeenCalledWith({
			messageType: 'create_market',
			marketId: 'market-1',
			symbol: 'BTC_USDC',
			feeds: validFeeds,
		});
	});
});
