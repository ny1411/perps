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
process.env.PUBLIC_JWT_SECRET = 'test-auth-jwt-secret';
process.env.SKIP_ENGINE_REPLY_LOOP = '1';

const mockUserCreate = mock(async (args: any) => ({
	id: 'user-1',
	username: args.data.username,
	email: args.data.email,
	password: args.data.password,
	balance: '0',
	isAdmin: false,
}));
const mockUserFindFirst = mock(async (_args: any) => null as any);
const mockUserFindUnique = mock(async (_args: any) => null as any);
const mockMarketFindMany = mock(async (_args?: any) => [] as any[]);
const mockSendToEngineQueue = mock(async (_msg: any) => ({
	loopbackId: 'lb-1',
	status: 'accepted' as const,
}));

mock.module('db', () => ({
	prisma: {
		user: {
			create: mockUserCreate,
			findFirst: mockUserFindFirst,
			findUnique: mockUserFindUnique,
		},
		market: {
			findMany: mockMarketFindMany,
		},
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

describe('Auth password hashing and sanitized 500 responses', () => {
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
		userToken = jwt.sign({ userId: 'user-1' }, process.env.PUBLIC_JWT_SECRET!);
	});

	afterAll(async () => {
		if (prevJwtSecret === undefined) {
			delete process.env.PUBLIC_JWT_SECRET;
		} else {
			process.env.PUBLIC_JWT_SECRET = prevJwtSecret;
		}
		await new Promise<void>((resolve, reject) => {
			server.close((error) => (error ? reject(error) : resolve()));
		});
	});

	afterEach(() => {
		process.env.PUBLIC_JWT_SECRET = 'test-auth-jwt-secret';
	});

	beforeEach(() => {
		process.env.PUBLIC_JWT_SECRET = 'test-auth-jwt-secret';
		mockUserCreate.mockReset();
		mockUserCreate.mockImplementation(async (args: any) => ({
			id: 'user-1',
			username: args.data.username,
			email: args.data.email,
			password: args.data.password,
			balance: '0',
			isAdmin: false,
		}));
		mockUserFindFirst.mockReset();
		mockUserFindUnique.mockReset();
		mockMarketFindMany.mockReset();
		mockMarketFindMany.mockResolvedValue([]);
		mockSendToEngineQueue.mockReset();
		mockSendToEngineQueue.mockResolvedValue({
			loopbackId: 'lb-1',
			status: 'accepted',
		});
	});

	test('POST /auth/signup hashes password before saving and omits password from response', async () => {
		const rawPassword = 'CorrectHorseBatteryStaple1!';
		const res = await fetch(`${baseUrl}/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'alice',
				email: 'alice@example.com',
				password: rawPassword,
			}),
		});

		const body = (await res.json()) as Record<string, unknown>;
		expect(res.status).toBe(201);
		expect(body).toEqual({
			status: 'success',
			message: 'New user added',
			id: 'user-1',
		});
		expect(body).not.toHaveProperty('password');

		expect(mockUserCreate).toHaveBeenCalledTimes(1);
		const savedData = mockUserCreate.mock.calls[0]![0].data;
		expect(savedData.password).not.toBe(rawPassword);
		expect(await Bun.password.verify(rawPassword, savedData.password)).toBe(
			true,
		);
	});

	test('POST /auth/signup rejects short or whitespace-only passwords', async () => {
		const shortRes = await fetch(`${baseUrl}/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'alice',
				email: 'alice@example.com',
				password: 'short',
			}),
		});
		expect(shortRes.status).toBe(400);

		const blankRes = await fetch(`${baseUrl}/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'alice',
				email: 'alice@example.com',
				password: '        ',
			}),
		});
		expect(blankRes.status).toBe(400);
		expect(mockUserCreate).not.toHaveBeenCalled();
	});

	test('POST /auth/signin verifies stored password hash and returns JWT', async () => {
		const rawPassword = 'CorrectHorseBatteryStaple1!';
		const storedHash = await Bun.password.hash(rawPassword);
		mockUserFindFirst.mockResolvedValueOnce({
			id: 'user-1',
			username: 'alice',
			email: 'alice@example.com',
			password: storedHash,
			balance: '0',
		});

		const res = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'alice',
				password: rawPassword,
			}),
		});

		const body = (await res.json()) as {
			status: string;
			message: string;
			token?: string;
		};
		expect(res.status).toBe(201);
		expect(body.status).toBe('success');
		expect(typeof body.token).toBe('string');
		expect(body).not.toHaveProperty('password');

		const decoded = jwt.verify(
			body.token!,
			process.env.PUBLIC_JWT_SECRET!,
		) as jwt.JwtPayload;
		expect(decoded.userId).toBe('user-1');
	});

	test('POST /auth/signin rejects wrong password and fails closed on non-hash stored values', async () => {
		const storedHash = await Bun.password.hash('CorrectHorseBatteryStaple1!');
		mockUserFindFirst.mockResolvedValueOnce({
			id: 'user-1',
			username: 'alice',
			password: storedHash,
		});

		const wrongRes = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'alice',
				password: 'WrongPassword123!',
			}),
		});
		expect(wrongRes.status).toBe(404);

		// Simulate an unhashed legacy password or corrupted hash in DB: must fail closed (404), not 500.
		mockUserFindFirst.mockResolvedValueOnce({
			id: 'user-1',
			username: 'legacy',
			password: 'plaintext-password',
		});

		const legacyRes = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'legacy',
				password: 'plaintext-password',
			}),
		});
		expect(legacyRes.status).toBe(404);
	});

	test('POST /auth/signin returns 404 when user is not found and 500 if JWT secret is missing or blank', async () => {
		mockUserFindFirst.mockResolvedValueOnce(null);
		const missingRes = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'nobody',
				password: 'Password123',
			}),
		});
		expect(missingRes.status).toBe(404);

		const storedHash = await Bun.password.hash('Password123');
		mockUserFindFirst.mockResolvedValueOnce({
			id: 'user-1',
			username: 'alice',
			password: storedHash,
		});
		delete process.env.PUBLIC_JWT_SECRET;
		const noSecretRes = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'alice',
				password: 'Password123',
			}),
		});
		const noSecretBody = (await noSecretRes.json()) as Record<string, unknown>;
		expect(noSecretRes.status).toBe(500);
		expect(noSecretBody).not.toHaveProperty('error');

		mockUserFindFirst.mockResolvedValueOnce({
			id: 'user-1',
			username: 'alice',
			password: storedHash,
		});
		process.env.PUBLIC_JWT_SECRET = '   ';
		const blankSecretRes = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'alice',
				password: 'Password123',
			}),
		});
		expect(blankSecretRes.status).toBe(500);
	});

	test('GET /dashboard, POST /onramp, and /risk/* do not leak raw error objects or internal messages', async () => {
		mockMarketFindMany.mockRejectedValueOnce(
			new Error('sensitive postgres connection string'),
		);
		const dashErrRes = await fetch(`${baseUrl}/dashboard`, {
			headers: { token: userToken },
		});
		const dashErrBody = (await dashErrRes.json()) as Record<string, unknown>;
		expect(dashErrRes.status).toBe(500);
		expect(dashErrBody).toEqual({
			status: 'error',
			message: 'Internal server error',
		});
		expect(dashErrBody).not.toHaveProperty('error');

		// Inner catch block of /onramp when sendToEngineQueue fails.
		mockUserFindFirst.mockResolvedValueOnce({ id: 'user-1', balance: '100' });
		mockSendToEngineQueue.mockRejectedValueOnce(
			new Error('redis://secret@10.0.0.5:6379 ECONNREFUSED'),
		);
		const onrampInnerErrRes = await fetch(`${baseUrl}/onramp`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', token: userToken },
			body: JSON.stringify({ amount: '100' }),
		});
		const onrampInnerErrBody = (await onrampInnerErrRes.json()) as Record<
			string,
			unknown
		>;
		expect(onrampInnerErrRes.status).toBe(500);
		expect(onrampInnerErrBody).toEqual({
			status: 'error',
			message: 'Engine unavailable',
		});
		expect(onrampInnerErrBody).not.toHaveProperty('error');

		// Outer catch block of /onramp (DB failure before inner try/catch).
		mockUserFindFirst.mockRejectedValueOnce(
			new Error('secret internal db error'),
		);
		const onrampErrRes = await fetch(`${baseUrl}/onramp`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', token: userToken },
			body: JSON.stringify({ amount: '100' }),
		});
		const onrampErrBody = (await onrampErrRes.json()) as Record<
			string,
			unknown
		>;
		expect(onrampErrRes.status).toBe(500);
		expect(onrampErrBody).toEqual({
			status: 'error',
			message: 'Engine unavailable',
		});
		expect(onrampErrBody).not.toHaveProperty('error');

		mockSendToEngineQueue.mockRejectedValueOnce(
			new Error('secret redis cluster failure'),
		);
		const insErrRes = await fetch(`${baseUrl}/risk/insurance-fund`);
		expect(insErrRes.status).toBe(502);
		expect(await insErrRes.json()).toEqual({
			status: 'error',
			message: 'Engine unavailable',
		});

		mockSendToEngineQueue.mockRejectedValueOnce(
			new Error('secret redis cluster failure'),
		);
		const liqErrRes = await fetch(`${baseUrl}/risk/liquidations`, {
			headers: { token: userToken },
		});
		expect(liqErrRes.status).toBe(502);
		expect(await liqErrRes.json()).toEqual({
			status: 'error',
			message: 'Engine unavailable',
		});
	});

	test('POST /orders, DELETE /orders, and GET /positions/open omit raw error objects on 500', async () => {
		mockSendToEngineQueue.mockRejectedValueOnce(new Error('internal redis err'));
		const createOrderRes = await fetch(`${baseUrl}/orders`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', token: userToken },
			body: JSON.stringify({
				marketId: 'mkt-1',
				orderType: 'limit',
				price: '100',
				side: 'buy',
				qty: '1',
				leverage: '5',
			}),
		});
		const createOrderBody = (await createOrderRes.json()) as Record<
			string,
			unknown
		>;
		expect(createOrderRes.status).toBe(500);
		expect(createOrderBody).toEqual({
			status: 'error',
			message: 'Internal Server Error',
		});
		expect(createOrderBody).not.toHaveProperty('error');

		mockUserFindFirst.mockResolvedValueOnce({ id: 'user-1' });
		mockSendToEngineQueue.mockRejectedValueOnce(new Error('internal redis err'));
		const deleteOrderRes = await fetch(`${baseUrl}/orders`, {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json', token: userToken },
			body: JSON.stringify({
				marketId: 'mkt-1',
				orderId: 'order-123',
			}),
		});
		const deleteOrderBody = (await deleteOrderRes.json()) as Record<
			string,
			unknown
		>;
		expect(deleteOrderRes.status).toBe(500);
		expect(deleteOrderBody).toEqual({
			status: 'error',
			message: 'Engine unavailable',
		});
		expect(deleteOrderBody).not.toHaveProperty('error');

		mockSendToEngineQueue.mockRejectedValueOnce(new Error('internal redis err'));
		const posRes = await fetch(`${baseUrl}/positions/open`, {
			headers: { token: userToken },
		});
		const posBody = (await posRes.json()) as Record<string, unknown>;
		expect(posRes.status).toBe(500);
		expect(posBody).toEqual({
			status: 'error',
			message: 'Engine unavailable',
		});
		expect(posBody).not.toHaveProperty('error');

		mockUserFindFirst.mockResolvedValueOnce({
			id: 'user-1',
			username: 'alice',
			email: 'alice@example.com',
		});
		mockSendToEngineQueue.mockRejectedValueOnce(new Error('internal redis err'));
		const accountRes = await fetch(`${baseUrl}/account`, {
			headers: { token: userToken },
		});
		const accountBody = (await accountRes.json()) as Record<string, unknown>;
		expect(accountRes.status).toBe(500);
		expect(accountBody).toEqual({
			status: 'error',
			message: 'Unable to fetch account',
		});
		expect(accountBody).not.toHaveProperty('error');

		// Whitespace-only PUBLIC_JWT_SECRET must fail closed in authMiddleware too.
		const whitespaceSecretToken = jwt.sign({ userId: 'user-1' }, '   ');
		process.env.PUBLIC_JWT_SECRET = '   ';
		const authFailRes = await fetch(`${baseUrl}/dashboard`, {
			headers: { token: whitespaceSecretToken },
		});
		expect(authFailRes.status).toBe(401);
	});

	test('signup followed by signin round-trips password hash cleanly', async () => {
		let savedUser: {
			id: string;
			username: string;
			email: string;
			password: string;
			balance: string;
			isAdmin: boolean;
		} | null = null;
		mockUserCreate.mockImplementationOnce(async (args: any) => {
			savedUser = {
				id: 'user-roundtrip',
				username: args.data.username,
				email: args.data.email,
				password: args.data.password,
				balance: '0',
				isAdmin: false,
			};
			return savedUser;
		});
		mockUserFindFirst.mockImplementationOnce(async () => savedUser);

		const signupRes = await fetch(`${baseUrl}/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'bob',
				email: 'bob@example.com',
				password: 'SuperSecretPassword99',
			}),
		});
		expect(signupRes.status).toBe(201);
		expect(savedUser).not.toBeNull();
		expect(savedUser!.password).not.toBe('SuperSecretPassword99');

		const signinRes = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'bob',
				password: 'SuperSecretPassword99',
			}),
		});
		const signinBody = (await signinRes.json()) as {
			status: string;
			token?: string;
		};
		expect(signinRes.status).toBe(201);
		expect(signinBody.status).toBe('success');
		expect(typeof signinBody.token).toBe('string');
	});

	test('signup trims username and email, preserves password, and handles non-Prisma errors safely', async () => {
		let savedUser: {
			id: string;
			username: string;
			email: string;
			password: string;
			balance: string;
			isAdmin: boolean;
		} | null = null;
		mockUserCreate.mockImplementationOnce(async (args: any) => {
			savedUser = {
				id: 'user-trimmed',
				username: args.data.username,
				email: args.data.email,
				password: args.data.password,
				balance: '0',
				isAdmin: false,
			};
			return savedUser;
		});
		mockUserFindFirst.mockImplementationOnce(async (args: any) => {
			expect(args.where.username).toBe('carol');
			return savedUser;
		});

		const signupRes = await fetch(`${baseUrl}/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: '  carol  ',
				email: '  carol@example.com  ',
				password: '  PassWithSpaces1  ',
			}),
		});
		expect(signupRes.status).toBe(201);
		expect(savedUser!.username).toBe('carol');
		expect(savedUser!.email).toBe('carol@example.com');

		const signinRes = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: '  carol  ',
				password: '  PassWithSpaces1  ',
			}),
		});
		expect(signinRes.status).toBe(201);

		// Unexpected non-Prisma failure returns generic 500 without leaking raw details.
		mockUserCreate.mockRejectedValueOnce(new Error('unexpected non-prisma failure'));
		const errRes = await fetch(`${baseUrl}/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'dave',
				email: 'dave@example.com',
				password: 'SuperSecretPassword99',
			}),
		});
		expect(errRes.status).toBe(500);
		expect(await errRes.json()).toEqual({
			status: 'error',
			message: 'Internal server error',
		});

		// Prisma P1000 returns a valid numeric HTTP code (503), not undefined.
		mockMarketFindMany.mockRejectedValueOnce(
			new RealPrisma.PrismaClientKnownRequestError('auth failed', {
				code: 'P1000',
				clientVersion: '7.10.1',
			}),
		);
		const p1000Res = await fetch(`${baseUrl}/dashboard`, {
			headers: { token: userToken },
		});
		expect(p1000Res.status).toBe(503);
		expect(await p1000Res.json()).toEqual({
			status: 'error',
			message: 'Database authentication failed',
		});

		// Prisma P2002 on signup returns 409 cleanly.
		mockUserCreate.mockRejectedValueOnce(
			new RealPrisma.PrismaClientKnownRequestError('unique failed', {
				code: 'P2002',
				clientVersion: '7.10.1',
			}),
		);
		const dupRes = await fetch(`${baseUrl}/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'carol',
				email: 'carol@example.com',
				password: 'SuperSecretPassword99',
			}),
		});
		expect(dupRes.status).toBe(409);
	});

	test('unhandled async middleware errors return sanitized 500 JSON without stack trace', async () => {
		const brokenApp = createApp({
			rateLimitStore: {
				async increment() {
					throw new Error('sensitive redis stack details');
				},
			},
		});

		let brokenServer!: ReturnType<typeof brokenApp.listen>;
		const brokenUrl = await new Promise<string>((resolve) => {
			brokenServer = brokenApp.listen(0, '127.0.0.1', () => {
				const addr = brokenServer.address();
				if (addr && typeof addr !== 'string') {
					resolve(`http://127.0.0.1:${addr.port}`);
				}
			});
		});

		try {
			const res = await fetch(`${brokenUrl}/dashboard`, {
				headers: { token: userToken },
			});
			const body = (await res.json()) as Record<string, unknown>;
			expect(res.status).toBe(500);
			expect(body).toEqual({
				status: 'error',
				message: 'Internal server error',
			});
			expect(body).not.toHaveProperty('error');
		} finally {
			await new Promise<void>((resolve, reject) => {
				brokenServer.close((err) => (err ? reject(err) : resolve()));
			});
		}
	});
});
