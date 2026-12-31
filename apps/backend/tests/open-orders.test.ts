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
import { Prisma as RealPrisma } from '../../../packages/db/generated/prisma/client';

if (!process.env.PUBLIC_JWT_SECRET?.trim()) {
	process.env.PUBLIC_JWT_SECRET = 'unit-open-orders-jwt-secret';
}
process.env.SKIP_ENGINE_REPLY_LOOP = '1';

const mockSendToEngineQueue = mock(async (_msg: any) => ({
	loopbackId: 'lb-1',
	status: 'accepted' as const,
	openOrders: [],
}));

mock.module('db', () => ({
	prisma: {
		user: { findFirst: mock(async () => null) },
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

const { ordersRoute } = await import('../src/routes/order');
const { parseEngineWireReply } = await import(
	'../src/infrastructure/redis/engineQueue/parseEngineWireReply'
);

describe('GET /orders/open endpoints and wire parsing', () => {
	let server: ReturnType<express.Express['listen']>;
	let baseUrl = '';
	let userToken = '';

	beforeAll(async () => {
		const app = express();
		app.use(express.json());
		app.use('/orders', ordersRoute);
		server = app.listen(0, '127.0.0.1');
		await new Promise<void>((resolve) => server.once('listening', resolve));
		const addr = server.address();
		if (!addr || typeof addr === 'string') throw new Error('No port');
		baseUrl = `http://127.0.0.1:${addr.port}`;
		userToken = jwt.sign(
			{ userId: 'bot-user-1' },
			process.env.PUBLIC_JWT_SECRET!,
		);
	});

	afterAll(async () => {
		await new Promise<void>((resolve, reject) =>
			server.close((err) => (err ? reject(err) : resolve())),
		);
	});

	beforeEach(() => {
		if (!process.env.PUBLIC_JWT_SECRET?.trim()) {
			process.env.PUBLIC_JWT_SECRET = 'unit-open-orders-jwt-secret';
		}
		mockSendToEngineQueue.mockReset();
		mockSendToEngineQueue.mockResolvedValue({
			loopbackId: 'lb-1',
			status: 'accepted',
			openOrders: [],
		});
	});

	test('parseEngineWireReply decodes openOrders JSON array', () => {
		const parsed = parseEngineWireReply({
			loopbackId: 'lb-open',
			status: 'accepted',
			openOrders: JSON.stringify([
				{
					orderId: 'order-1',
					marketId: 'mkt-1',
					symbol: 'SOL_USDC',
					side: 'buy',
					price: '99.5',
					qty: '2',
					filledQty: '0',
					remainingQty: '2',
					leverage: '5',
					status: 'Open',
				},
			]),
		});

		expect(parsed.openOrders).toHaveLength(1);
		expect(parsed.openOrders?.[0]?.orderId).toBe('order-1');
	});

	test('GET /orders/open and GET /orders/open/:marketId require auth and forward to engine', async () => {
		const unauth = await fetch(`${baseUrl}/orders/open`);
		expect(unauth.status).toBe(401);

		const sampleOrders = [
			{
				orderId: 'order-1',
				marketId: 'mkt-1',
				symbol: 'SOL_USDC',
				side: 'buy',
				price: '99.5',
				qty: '2',
				filledQty: '0',
				remainingQty: '2',
				leverage: '5',
				status: 'Open',
			},
		];
		mockSendToEngineQueue.mockResolvedValueOnce({
			loopbackId: 'lb-all',
			status: 'accepted',
			openOrders: sampleOrders as any,
		});

		const allRes = await fetch(`${baseUrl}/orders/open`, {
			headers: { token: userToken },
		});
		expect(allRes.status).toBe(200);
		expect(await allRes.json()).toEqual({
			status: 'success',
			openOrders: sampleOrders,
		});
		expect(mockSendToEngineQueue).toHaveBeenCalledWith({
			messageType: 'get_open_orders',
			userId: 'bot-user-1',
		});

		mockSendToEngineQueue.mockResolvedValueOnce({
			loopbackId: 'lb-mkt',
			status: 'accepted',
			openOrders: sampleOrders as any,
		});

		const mktRes = await fetch(`${baseUrl}/orders/open/mkt-1`, {
			headers: { token: userToken },
		});
		expect(mktRes.status).toBe(200);
		expect(mockSendToEngineQueue).toHaveBeenCalledWith({
			messageType: 'get_open_orders',
			userId: 'bot-user-1',
			marketId: 'mkt-1',
		});
	});
});
