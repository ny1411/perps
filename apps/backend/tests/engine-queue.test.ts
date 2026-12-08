import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';

const enqueued: any[] = [];
const operations = new Map<string, string>();
let failEnqueue = false;
const redis = {
	hGet: async (_key: string, id: string) => operations.get(id),
	multi() {
		const tx = {
			hSet(_key: string, id: string, value: string) {
				operations.set(id, value);
				return tx;
			},
			xAdd(_key: string, _id: string, payload: any) {
				enqueued.push(payload);
				return tx;
			},
			async exec() {
				if (failEnqueue) throw new Error('connection lost');
				return [];
			},
		};
		return tx;
	},
};
mock.module('../src/infrastructure/redis/engineQueue/redisClient', () => ({
	client: redis,
}));
const { sendToEngineQueue } =
	await import('../src/infrastructure/redis/engineQueue/sendToEngineQueue');
const { loopbackResolves, getPendingReply, deletePendingReply } =
	await import('../src/infrastructure/redis/pendingReply');
const { OperationPendingError } =
	await import('../src/infrastructure/redis/engineQueue/operationPending');
const { operationsRouter } = await import('../src/routes/operations');
const express = (await import('express')).default;
const jwt = (await import('jsonwebtoken')).default;

const originalTimeout = globalThis.setTimeout;
const originalClear = globalThis.clearTimeout;
let timers: { run: () => void; cancelled: boolean; delay: number }[] = [];

describe('Backend engine queue lifecycle', () => {
	beforeEach(() => {
		enqueued.length = 0;
		operations.clear();
		loopbackResolves.clear();
		timers = [];
		failEnqueue = false;
		globalThis.setTimeout = ((run: () => void, delay: number) => {
			const timer = { run, delay, cancelled: false };
			timers.push(timer);
			return timer;
		}) as any;
		globalThis.clearTimeout = ((timer: any) => {
			timer.cancelled = true;
		}) as any;
	});
	afterEach(() => {
		globalThis.setTimeout = originalTimeout;
		globalThis.clearTimeout = originalClear;
		loopbackResolves.clear();
	});

	test('successful reply clears the timer and leaves the command in the replay log', async () => {
		const result = sendToEngineQueue({
			messageType: 'onramp',
			userId: 'u1',
			amount: '100',
		});
		const command = enqueued[0];
		expect(Number(command.expiresAt) - Number(command.submittedAt)).toBe(
			10_000,
		);
		const pending = getPendingReply(command.loopbackId)!;
		pending.resolve({ loopbackId: command.loopbackId, status: 'accepted' });
		deletePendingReply(command.loopbackId);
		expect((await result).status).toBe('accepted');
		expect(timers[0]!.cancelled).toBe(true);
		timers[0]!.run();
		expect(enqueued.length).toBe(1);
		expect(loopbackResolves.size).toBe(0);
	});

	test('timeout rejects only the waiter as pending and keeps the command and status record', async () => {
		const result = sendToEngineQueue({
			messageType: 'onramp',
			userId: 'u1',
			amount: '100',
		});
		const caught = result.catch((error) => error);
		timers[0]!.run();
		const error = await caught;
		expect(error).toBeInstanceOf(OperationPendingError);
		expect(error.message).toBe('Operation is pending');
		expect(error.operationId).toBe(enqueued[0].loopbackId);
		expect(loopbackResolves.size).toBe(0);
		expect(operations.has(error.operationId)).toBe(true);
		expect(enqueued.length).toBe(1);
	});

	test('cancellation has no execution deadline but still has a ten-second response waiter', async () => {
		const result = sendToEngineQueue({
			messageType: 'cancel_order',
			userId: 'u1',
			orderId: 'o1',
			marketId: 'm1',
		}).catch((error) => error);
		expect(enqueued[0].expiresAt).toBeUndefined();
		expect(timers[0]!.delay).toBe(10_000);
		timers[0]!.run();
		expect(await result).toBeInstanceOf(OperationPendingError);
	});

	test('lost enqueue acknowledgement is pending rather than a false failure', async () => {
		failEnqueue = true;
		const error = await sendToEngineQueue({
			messageType: 'get_positions',
			userId: 'u1',
		}).catch((error) => error);
		expect(error).toBeInstanceOf(OperationPendingError);
		expect(timers[0]!.cancelled).toBe(true);
	});
});

describe('Operation status ownership and durable outcomes', () => {
	test('only the owner or administrator can read an operation; completed rejection remains expired', async () => {
		process.env.PUBLIC_JWT_SECRET = 'queue-test-secret';
		process.env.ADMIN_SECRET = 'queue-test-admin';
		operations.set('op1', JSON.stringify({ userId: 'u1', status: 'pending' }));
		const app = express();
		app.use('/operations', operationsRouter);
		const server = app.listen(0);
		await new Promise<void>((resolve) => server.once('listening', resolve));
		const address = server.address() as { port: number };
		const url = `http://127.0.0.1:${address.port}/operations/op1`;
		const owner = jwt.sign({ userId: 'u1' }, process.env.PUBLIC_JWT_SECRET);
		const stranger = jwt.sign({ userId: 'u2' }, process.env.PUBLIC_JWT_SECRET);
		try {
			expect((await fetch(url)).status).toBe(401);
			expect((await fetch(url, { headers: { token: stranger } })).status).toBe(
				403,
			);
			const pending = (await (
				await fetch(url, { headers: { token: owner } })
			).json()) as any;
			expect(pending.status).toBe('pending');
			operations.set(
				'op1',
				JSON.stringify({
					userId: 'u1',
					reply: {
						loopbackId: 'op1',
						status: 'rejected',
						message: 'Operation expired',
						code: 'OPERATION_EXPIRED',
					},
				}),
			);
			const completed = (await (
				await fetch(url, { headers: { token: owner } })
			).json()) as any;
			expect(completed.status).toBe('completed');
			expect(completed.reply.code).toBe('OPERATION_EXPIRED');
			expect(
				(await fetch(url, { headers: { token: process.env.ADMIN_SECRET } }))
					.status,
			).toBe(200);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
