import {
	describe,
	test,
	expect,
	beforeAll,
	afterAll,
	beforeEach,
} from 'bun:test';

import jwt from 'jsonwebtoken';
import { prisma, mockLoopback, MockPrismaError } from './setup.test';

process.env.PUBLIC_JWT_SECRET ??= 'unit-public-jwt-secret';
process.env.ADMIN_SECRET ??= 'unit-admin-secret';
const jwt_secret = process.env.PUBLIC_JWT_SECRET;
const admin_secret = process.env.ADMIN_SECRET;

const { app } = await import('../src/index');

let server: ReturnType<typeof app.listen>;
let BASE_URL = '';

const unique = crypto.randomUUID();

const user = {
	username: `user-${unique}`,
	email: `${unique}@example.com`,
	password: 'Password123',
};

let token = '';

async function request(
	path: string,
	method = 'GET',
	body?: unknown,
	headers: Record<string, string> = {},
) {
	const response = await fetch(`${BASE_URL}${path}`, {
		method,
		headers: {
			'Content-Type': 'application/json',
			...headers,
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});

	return {
		status: response.status,
		data: await response.json(),
	};
}

function authHeaders() {
	return { token };
}

function adminHeaders() {
	return { token: admin_secret };
}

beforeAll(async () => {
	server = app.listen(0);

	await new Promise<void>((resolve) => {
		server.once('listening', resolve);
	});

	const address = server.address();

	if (!address || typeof address === 'string') {
		throw new Error('Could not obtain test server address');
	}

	BASE_URL = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
	await new Promise<void>((resolve, reject) => {
		server.close((error) => {
			if (error) reject(error);
			else resolve();
		});
	});
});

// =============================================
// SIGNUP
// =============================================

describe('POST /signup', () => {
	beforeEach(() => {
		prisma.user.create.mockClear();
	});

	test('creates a new user', async () => {
		const response = await request('/signup', 'POST', user);

		expect(response.status).toBe(201);
		expect(response.data.status).toBe('success');
		expect(response.data.id).toBeDefined();
		expect(prisma.user.create).toHaveBeenCalledTimes(1);
		expect(prisma.user.create).toHaveBeenCalledWith({
			data: user,
		});
	});

	test('rejects missing username', async () => {
		const response = await request('/signup', 'POST', {
			email: user.email,
			password: user.password,
		});

		expect(response.status).toBe(400);
	});

	test('rejects invalid email type', async () => {
		const response = await request('/signup', 'POST', {
			username: user.username,
			email: 123,
			password: user.password,
		});

		expect(response.status).toBe(400);
	});

	test('rejects empty password', async () => {
		const response = await request('/signup', 'POST', {
			...user,
			password: '',
		});

		expect(response.status).toBe(400);
	});

	test('rejects passwords shorter than 8 characters', async () => {
		const response = await request('/signup', 'POST', {
			...user,
			password: '1234567',
		});

		expect(response.status).toBe(400);
	});

	test('returns 500 when database creation fails', async () => {
		prisma.user.create.mockRejectedValueOnce(new Error('Database unavailable'));

		const response = await request('/signup', 'POST', user);

		expect(response.status).toBe(500);
	});
});

// =============================================
// SIGNIN
// =============================================

describe('POST /signin', () => {
	beforeEach(() => {
		prisma.user.findFirst.mockReset();

		prisma.user.findFirst.mockResolvedValue({
			id: 'user-1',
			username: user.username,
			email: user.email,
			password: user.password,
			balance: '0',
		} as any);
	});

	test('successfully signs in and generates JWT', async () => {
		const response = await request('/signin', 'POST', {
			username: user.username,
			password: user.password,
		});

		expect(response.status).toBe(201);
		expect(response.data.status).toBe('success');

		token = response.data.token;

		const decoded = jwt.verify(token, jwt_secret) as jwt.JwtPayload;

		expect(decoded.userId).toBe('user-1');
	});

	test('rejects missing username', async () => {
		const response = await request('/signin', 'POST', {
			password: user.password,
		});

		expect(response.status).toBe(400);
	});

	test('rejects missing password', async () => {
		const response = await request('/signin', 'POST', {
			username: user.username,
		});

		expect(response.status).toBe(400);
	});

	test('returns 404 for incorrect password', async () => {
		const response = await request('/signin', 'POST', {
			username: user.username,
			password: 'WrongPassword123',
		});

		expect(response.status).toBe(404);
	});

	test('returns 404 if user does not exist', async () => {
		prisma.user.findFirst.mockResolvedValueOnce(null as any);

		const response = await request('/signin', 'POST', {
			username: user.username,
			password: user.password,
		});

		expect(response.status).toBe(404);
	});
});

// =============================================
// ONRAMP
// =============================================

describe('POST /onramp', () => {
	beforeEach(() => {
		prisma.user.findFirst.mockResolvedValue({
			id: 'user-1',
			balance: '100',
		} as any);

		prisma.user.update.mockResolvedValue({
			id: 'user-1',
			balance: '150',
		} as any);

		mockLoopback.mockResolvedValue({
			loopbackId: 'loopback-1',
			status: 'accepted',
		} as any);
	});

	test('rejects unauthenticated requests', async () => {
		const response = await request('/onramp', 'POST', {
			amount: '100',
		});

		expect(response.status).toBe(401);
	});

	test('rejects negative deposits', async () => {
		const response = await request(
			'/onramp',
			'POST',
			{ amount: '-100' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects zero deposits', async () => {
		const response = await request(
			'/onramp',
			'POST',
			{ amount: '0' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects numeric amount instead of string', async () => {
		const response = await request(
			'/onramp',
			'POST',
			{ amount: 100 },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('successfully deposits balance', async () => {
		const response = await request(
			'/onramp',
			'POST',
			{ amount: '50' },
			authHeaders(),
		);

		expect(response.status).toBe(200);
		expect(response.data.status).toBe('success');

		expect(prisma.user.update).toHaveBeenCalledWith({
			where: { id: 'user-1' },
			data: { balance: '150' },
		});

		expect(mockLoopback).toHaveBeenCalledWith({
			messageType: 'onramp',
			userId: 'user-1',
			amount: '150',
		});
	});

	test('returns 401 when user does not exist', async () => {
		prisma.user.findFirst.mockResolvedValueOnce(null as any);

		const response = await request(
			'/onramp',
			'POST',
			{ amount: '50' },
			authHeaders(),
		);

		expect(response.status).toBe(401);
	});

	test('returns 500 when engine communication fails', async () => {
		mockLoopback.mockRejectedValueOnce(new Error('Engine unavailable'));

		const response = await request(
			'/onramp',
			'POST',
			{ amount: '50' },
			authHeaders(),
		);

		expect(response.status).toBe(500);
	});
});

// =============================================
// ORDER

// POST /order
// =============================================

describe('POST /order', () => {
	const validOrder = {
		marketId: 'market-1',
		orderType: 'limit',
		price: '100',
		side: 'buy',
		qty: '1',
		leverage: '10',
	};

	beforeEach(() => {
		mockLoopback.mockReset();

		mockLoopback.mockResolvedValue({
			loopbackId: 'loopback-1',
			status: 'accepted',
			result: {
				orderId: 'order-1',
				status: 'Open',
				filledQty: '0',
				remainingQty: '1',
				fills: [],
			},
			orderId: 'order-1',
			initialMargin: '10',
		} as any);
	});

	test('rejects unauthenticated order', async () => {
		const response = await request('/order', 'POST', validOrder);

		expect(response.status).toBe(401);
	});

	test('rejects missing marketId', async () => {
		const response = await request(
			'/order',
			'POST',
			{ ...validOrder, marketId: '' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects unsupported order type', async () => {
		const response = await request(
			'/order',
			'POST',
			{ ...validOrder, orderType: 'stop' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects invalid side', async () => {
		const response = await request(
			'/order',
			'POST',
			{ ...validOrder, side: 'hold' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects zero quantity', async () => {
		const response = await request(
			'/order',
			'POST',
			{ ...validOrder, qty: '0' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects negative quantity', async () => {
		const response = await request(
			'/order',
			'POST',
			{ ...validOrder, qty: '-1' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects leverage below 1', async () => {
		const response = await request(
			'/order',
			'POST',
			{ ...validOrder, leverage: '0.5' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects invalid leverage', async () => {
		const response = await request(
			'/order',
			'POST',
			{ ...validOrder, leverage: 'abc' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects limit order without price', async () => {
		const { price, ...order } = validOrder;

		const response = await request('/order', 'POST', order, authHeaders());

		expect(response.status).toBe(400);
	});

	test('rejects zero limit price', async () => {
		const response = await request(
			'/order',
			'POST',
			{ ...validOrder, price: '0' },
			authHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('successfully creates limit order', async () => {
		const response = await request('/order', 'POST', validOrder, authHeaders());

		expect(response.status).toBe(200);
		expect(response.data.status).toBe('success');
		expect(response.data.orderId).toBe('order-1');
		expect(response.data.initialMargin).toBe('10');

		expect(mockLoopback).toHaveBeenCalledWith(
			expect.objectContaining({
				messageType: 'create_order',
				marketId: 'market-1',
				side: 'buy',
				type: 'limit',
				price: '100',
				qty: '1',
				leverage: '10',
			}),
		);
	});

	test('successfully creates market order without price', async () => {
		const { price, ...marketOrder } = validOrder;

		const response = await request(
			'/order',
			'POST',
			{ ...marketOrder, orderType: 'market' },
			authHeaders(),
		);

		expect(response.status).toBe(200);

		const command = mockLoopback.mock.calls[0]![0] as any;

		expect(command.type).toBe('market');
		expect(command).not.toHaveProperty('price');
	});

	test('returns 502 for invalid engine response', async () => {
		mockLoopback.mockResolvedValueOnce({
			status: 'rejected',
		} as any);

		const response = await request('/order', 'POST', validOrder, authHeaders());

		expect(response.status).toBe(502);
	});

	test('returns 500 when engine communication fails', async () => {
		mockLoopback.mockRejectedValueOnce(new Error('Engine unavailable'));

		const response = await request('/order', 'POST', validOrder, authHeaders());

		expect(response.status).toBe(500);
	});
});

// =============================================
// POST /admin/market
// =============================================

describe('POST /admin/market', () => {
	const validMarket = {
		slug: 'btc-usdt',
		imageUrl: 'https://example.com/btc.png',
	};

	beforeEach(() => {
		prisma.market.create.mockResolvedValue({
			id: 'market-1',
			...validMarket,
		} as any);

		mockLoopback.mockReset();

		mockLoopback.mockResolvedValue({
			loopbackId: 'loopback-1',
			status: 'accepted',
		} as any);
	});

	test('rejects empty slug', async () => {
		const response = await request(
			'/admin/market',
			'POST',
			{ ...validMarket, slug: '' },
			adminHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects invalid image URL', async () => {
		const response = await request(
			'/admin/market',
			'POST',
			{ ...validMarket, imageUrl: 'invalid-url' },
			adminHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects javascript URL', async () => {
		const response = await request(
			'/admin/market',
			'POST',
			{
				slug: 'btc-usdt',
				imageUrl: 'javascript:alert(1)',
			},
			adminHeaders(),
		);

		expect(response.status).toBe(400);
	});

	test('rejects missing admin token', async () => {
		const response = await request('/admin/market', 'POST', validMarket);

		expect(response.status).toBe(401);
	});

	test('rejects invalid admin token', async () => {
		const response = await request('/admin/market', 'POST', validMarket, {
			token: 'wrong-secret',
		});

		expect(response.status).toBe(401);
	});

	test('successfully creates market', async () => {
		const response = await request(
			'/admin/market',
			'POST',
			validMarket,
			adminHeaders(),
		);

		expect(response.status).toBe(201);
		expect(response.data.status).toBe('success');
		expect(response.data.marketId).toBe('market-1');

		expect(prisma.market.create).toHaveBeenCalledWith({
			data: validMarket,
		});

		expect(mockLoopback).toHaveBeenCalledWith({
			messageType: 'create_market',
			marketId: 'market-1',
		});
	});

	test('returns 409 for duplicate market slug', async () => {
		prisma.market.create.mockRejectedValueOnce(new MockPrismaError('P2002'));

		const response = await request(
			'/admin/market',
			'POST',
			validMarket,
			adminHeaders(),
		);

		expect(response.status).toBe(409);
	});

	test('returns 502 if engine rejects initialization', async () => {
		mockLoopback.mockResolvedValueOnce({
			status: 'rejected',
		} as any);

		const response = await request(
			'/admin/market',
			'POST',
			validMarket,
			adminHeaders(),
		);

		expect(response.status).toBe(502);
	});

	test('returns 503 if engine initialization throws', async () => {
		mockLoopback.mockRejectedValueOnce(new Error('Engine unavailable'));

		const response = await request(
			'/admin/market',
			'POST',
			validMarket,
			adminHeaders(),
		);

		expect(response.status).toBe(503);
	});
});

// =============================================
// POST /admin/market/:marketId/retry
// =============================================

describe('POST /admin/market/:marketId/retry', () => {
	beforeEach(() => {
		prisma.market.findUnique.mockResolvedValue({
			id: 'market-1',
		} as any);

		mockLoopback.mockReset();

		mockLoopback.mockResolvedValue({
			status: 'accepted',
		} as any);
	});

	test('rejects missing admin token', async () => {
		const response = await request('/admin/market/market-1/retry', 'POST');

		expect(response.status).toBe(401);
	});

	test('rejects invalid admin token', async () => {
		const response = await request(
			'/admin/market/market-1/retry',
			'POST',
			undefined,
			{ token: 'wrong-secret' },
		);

		expect(response.status).toBe(401);
	});

	test('returns 404 if market does not exist', async () => {
		prisma.market.findUnique.mockResolvedValueOnce(null as any);

		const response = await request(
			'/admin/market/unknown/retry',
			'POST',
			undefined,
			adminHeaders(),
		);

		expect(response.status).toBe(404);
	});

	test('successfully retries market initialization', async () => {
		const response = await request(
			'/admin/market/market-1/retry',
			'POST',
			undefined,
			adminHeaders(),
		);

		expect(response.status).toBe(200);
		expect(response.data.status).toBe('success');

		expect(mockLoopback).toHaveBeenCalledWith({
			messageType: 'create_market',
			marketId: 'market-1',
		});
	});

	test('returns 502 if engine rejects retry', async () => {
		mockLoopback.mockResolvedValueOnce({
			status: 'rejected',
		} as any);

		const response = await request(
			'/admin/market/market-1/retry',
			'POST',
			undefined,
			adminHeaders(),
		);

		expect(response.status).toBe(502);
	});

	test('returns 503 if engine communication fails', async () => {
		mockLoopback.mockRejectedValueOnce(new Error('Engine unavailable'));

		const response = await request(
			'/admin/market/market-1/retry',
			'POST',
			undefined,
			adminHeaders(),
		);

		expect(response.status).toBe(503);
	});
});
