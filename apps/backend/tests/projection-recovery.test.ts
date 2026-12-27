import { beforeEach, expect, mock, test } from 'bun:test';
import { Prisma as RealPrisma } from '../../../packages/db/generated/prisma/client';

process.env.SKIP_ENGINE_REPLY_LOOP = '1';
const update = mock(async (_args: any) => ({}));
mock.module('db', () => ({
	prisma: { user: { update } },
	Prisma: RealPrisma,
}));
mock.module('../src/infrastructure/redis/engineQueue/redisClient', () => ({
	BACKEND_CONSUMER_GROUP_ID: 'backend',
	client: { isReady: false },
	subscriber: Promise.resolve({}),
}));
const { handleEngineReply, readNextEngineReply } =
	await import('../src/infrastructure/redis/engineQueue/readFromEngineQueue');
const { setPendingReply, loopbackResolves } =
	await import('../src/infrastructure/redis/pendingReply');
beforeEach(() => {
	update.mockReset();
	update.mockResolvedValue({});
	loopbackResolves.clear();
});

test('pending reply is retried before any newer balance updates', async () => {
	const pending = [{ name: 'to-backend', messages: [{ id: '1000-0', message: {} }] }];
	const read = mock(async (..._args: any[]) => pending);
	expect(await readNextEngineReply({ xReadGroup: read } as any)).toBe(pending);
	expect(read).toHaveBeenCalledTimes(1);
	expect(read.mock.calls[0]![2]).toEqual([{ key: 'to-backend', id: '0' }]);
});

test('new replies are read only after the pending prefix is empty', async () => {
	const read = mock(async (..._args: any[]): Promise<any> => null);
	read.mockResolvedValueOnce([{ name: 'to-backend', messages: [] }]);
	await readNextEngineReply({ xReadGroup: read } as any);
	expect(read).toHaveBeenCalledTimes(2);
	expect(read.mock.calls[1]![2]).toEqual([{ key: 'to-backend', id: '>' }]);
});

test('database failure retains the reply and waiter; retry resolves and acknowledges only after projection succeeds', async () => {
	const resolve = mock(() => {});
	const ack = mock(async (..._args: any[]) => 1);
	setPendingReply('op1', { resolve, reject: () => {} });
	const entry = {
		id: '1000-0',
		message: {
			loopbackId: 'op1',
			status: 'accepted',
			balanceUpdates: '{"u1":"5000"}',
		},
	};
	update.mockRejectedValueOnce(new Error('Database temporarily unavailable'));
	await expect(handleEngineReply(entry, { xAck: ack } as any)).rejects.toThrow(
		'Balance projection incomplete',
	);
	expect(ack).not.toHaveBeenCalled();
	expect(resolve).not.toHaveBeenCalled();
	expect(loopbackResolves.has('op1')).toBe(true);
	await handleEngineReply(entry, { xAck: ack } as any);
	expect(resolve).toHaveBeenCalledTimes(1);
	expect(ack).toHaveBeenCalledWith('to-backend', 'backend', '1000-0');
	expect(loopbackResolves.has('op1')).toBe(false);
	expect(update).toHaveBeenCalledTimes(2);
});
