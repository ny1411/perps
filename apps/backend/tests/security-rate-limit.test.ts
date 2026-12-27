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
	process.env.PUBLIC_JWT_SECRET = 'unit-security-jwt-secret';
}
process.env.SKIP_ENGINE_REPLY_LOOP = '1';

mock.module('db', () => ({
	prisma: {
		user: { findFirst: mock(async () => null), findUnique: mock(async () => null) },
		market: { findMany: mock(async () => []) },
	},
	Prisma: RealPrisma,
}));

mock.module('../src/infrastructure/redis/engineQueue/redisClient', () => ({
	BACKEND_CONSUMER_GROUP_ID: 'backend-test',
	client: { isReady: false },
	subscriber: Promise.resolve({}),
}));

const { createApp } = await import('../src/app');
const {
	createMemoryRateLimitStore,
	createRateLimiter,
	createRedisRateLimitStore,
	getUserOrIpRateLimitKey,
} = await import('../src/middleware/rateLimit');

describe('Backend security middleware and rate limiting', () => {
	let baseUrl = '';
	let server: ReturnType<ReturnType<typeof createApp>['listen']>;

	beforeAll(async () => {
		const app = createApp();
		await new Promise<void>((resolve) => {
			server = app.listen(0, '127.0.0.1', () => {
				const addr = server.address();
				if (addr && typeof addr !== 'string') {
					baseUrl = `http://127.0.0.1:${addr.port}`;
				}
				resolve();
			});
		});
	});

	afterAll(async () => {
		delete process.env.CORS_ORIGIN;
		await new Promise<void>((resolve, reject) => {
			server.close((error) => (error ? reject(error) : resolve()));
		});
	});

	beforeEach(() => {
		if (!process.env.PUBLIC_JWT_SECRET?.trim()) {
			process.env.PUBLIC_JWT_SECRET = 'unit-security-jwt-secret';
		}
		delete process.env.CORS_ORIGIN;
	});

	test('GET /health returns 200 with security headers and without x-powered-by', async () => {
		const res = await fetch(`${baseUrl}/health`);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: 'ok' });
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('x-frame-options')).toBe('DENY');
		expect(res.headers.get('referrer-policy')).toBe(
			'strict-origin-when-cross-origin',
		);
		expect(res.headers.get('x-powered-by')).toBeNull();
	});

	test('enforces CORS_ORIGIN allowlist for preflight requests', async () => {
		process.env.CORS_ORIGIN = 'https://app.example.com';

		const allowed = await fetch(`${baseUrl}/health`, {
			method: 'OPTIONS',
			headers: { Origin: 'https://app.example.com' },
		});
		expect(allowed.status).toBe(204);
		expect(allowed.headers.get('access-control-allow-origin')).toBe(
			'https://app.example.com',
		);

		const blocked = await fetch(`${baseUrl}/health`, {
			method: 'OPTIONS',
			headers: { Origin: 'https://evil.example.com' },
		});
		expect(blocked.status).toBe(403);
	});

	test('rejects JSON payloads larger than 1mb with HTTP 413', async () => {
		const oversizedPayload = JSON.stringify({ data: 'a'.repeat(1_100_000) });
		const res = await fetch(`${baseUrl}/auth/signin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: oversizedPayload,
		});

		expect(res.status).toBe(413);
		expect(await res.json()).toEqual({
			status: 'error',
			message: 'Request body too large',
		});
	});

	test('rate limiter keys by authenticated userId first and trusts X-Forwarded-For otherwise', async () => {
		const limitedApp = express();
		limitedApp.set('trust proxy', 1);
		limitedApp.use(
			createRateLimiter({
				name: 'test',
				windowMs: 60_000,
				max: 2,
				keyGenerator: getUserOrIpRateLimitKey,
				store: createMemoryRateLimitStore(),
			}),
		);
		limitedApp.get('/ping', (_req, res) => res.json({ ok: true }));

		let testServer!: ReturnType<typeof limitedApp.listen>;
		const testUrl = await new Promise<string>((resolve) => {
			testServer = limitedApp.listen(0, '127.0.0.1', () => {
				const addr = testServer.address();
				if (addr && typeof addr !== 'string') {
					resolve(`http://127.0.0.1:${addr.port}`);
				}
			});
		});

		try {
			const tokenUserA = jwt.sign(
				{ userId: 'user-a' },
				process.env.PUBLIC_JWT_SECRET!,
			);
			const tokenUserB = jwt.sign(
				{ userId: 'user-b' },
				process.env.PUBLIC_JWT_SECRET!,
			);

			// Same shared proxy IP, different users -> separate buckets.
			expect(
				(
					await fetch(`${testUrl}/ping`, {
						headers: { token: tokenUserA, 'X-Forwarded-For': '203.0.113.10' },
					})
				).status,
			).toBe(200);
			expect(
				(
					await fetch(`${testUrl}/ping`, {
						headers: { token: tokenUserA, 'X-Forwarded-For': '203.0.113.10' },
					})
				).status,
			).toBe(200);

			const blockedUserA = await fetch(`${testUrl}/ping`, {
				headers: { token: tokenUserA, 'X-Forwarded-For': '203.0.113.10' },
			});
			expect(blockedUserA.status).toBe(429);
			expect(Number(blockedUserA.headers.get('retry-after'))).toBeGreaterThan(0);

			expect(
				(
					await fetch(`${testUrl}/ping`, {
						headers: { token: tokenUserB, 'X-Forwarded-For': '203.0.113.10' },
					})
				).status,
			).toBe(200);
		} finally {
			await new Promise<void>((resolve, reject) => {
				testServer.close((err) => (err ? reject(err) : resolve()));
			});
		}
	});

	test('Redis rate limit store uses Redis when ready and falls back to memory on failure', async () => {
		let count = 0;
		let expireCalls = 0;
		const store = createRedisRateLimitStore({
			isReady: true,
			async incr() {
				count += 1;
				return count;
			},
			async pExpire() {
				expireCalls += 1;
				return 1;
			},
		});

		const first = await store.increment('api:user:1', 60_000);
		const second = await store.increment('api:user:1', 60_000);
		expect(first.count).toBe(1);
		expect(second.count).toBe(2);
		expect(expireCalls).toBe(1);

		const failingStore = createRedisRateLimitStore({
			isReady: true,
			async incr() {
				throw new Error('redis down');
			},
			async pExpire() {
				return 0;
			},
		});

		expect((await failingStore.increment('api:user:1', 60_000)).count).toBe(1);
		expect((await failingStore.increment('api:user:1', 60_000)).count).toBe(2);
	});

	test('TRUST_PROXY_HOPS configures Express multi-hop proxy IP resolution for ALB + NGINX', async () => {
		const prevHops = process.env.TRUST_PROXY_HOPS;
		process.env.TRUST_PROXY_HOPS = '2';
		const proxiedApp = createApp({ rateLimitStore: createMemoryRateLimitStore() });
		expect(proxiedApp.get('trust proxy')).toBe(2);
		if (prevHops === undefined) {
			delete process.env.TRUST_PROXY_HOPS;
		} else {
			process.env.TRUST_PROXY_HOPS = prevHops;
		}
	});
});
