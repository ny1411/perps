import { expect, test } from 'bun:test';
import { createClient } from 'redis';
import { COMMIT_SCRIPT } from '../src/infrastructure/recovery/commitScript';

test.skipIf(process.env.RUN_REDIS_RECOVERY_TESTS !== '1')(
	'Redis journal atomically commits outputs and rejects duplicates or invalid targets before writing',
	async () => {
		const redis = await createClient({
			url: 'redis://127.0.0.1:6379',
			socket: { reconnectStrategy: false, connectTimeout: 1000 },
		})
			.on('error', () => {})
			.connect();
		const prefix = `recovery-test:${crypto.randomUUID()}:`;
		const keys = ['commits', 'operations', 'replies', 'trades', 'engine'].map(
			(name) => prefix + name,
		);
		const data = {
			id: '1000-0',
			previousId: '0-0',
			state: '{"lastProcessedId":"1000-0"}',
			operationId: 'op1',
			operation: '{"status":"accepted"}',
			outbound: [
				{
					stream: 'to-backend',
					payload: { loopbackId: 'op1', status: 'accepted' },
				},
			],
		};
		const commit = () =>
			redis.eval(COMMIT_SCRIPT, { keys, arguments: [JSON.stringify(data)] });
		try {
			// A bad output key must not leave a committed state or a successful reply.
			await redis.xAdd(keys[4]!, '1000-0', { type: 'test' });
			await redis.xAdd(keys[4]!, '1001-0', { type: 'test' });
			await redis.set(keys[3]!, 'wrong-type');
			expect(
				await commit().then(
					() => '',
					(error) => error.message,
				),
			).toContain('Unexpected recovery key type');
			expect(await redis.exists(keys[0]!)).toBe(0);
			expect(await redis.exists(keys[1]!)).toBe(0);
			expect(await redis.exists(keys[2]!)).toBe(0);
			await redis.del(keys[3]!);
			data.id = '1001-0';
			expect(
				await commit().then(
					() => '',
					(error) => error.message,
				),
			).toContain('not the next');
			data.id = '1000-0';
			expect(await commit()).toBe('1000-0');
			expect(await redis.xLen(keys[0]!)).toBe(1);
			expect(await redis.xLen(keys[2]!)).toBe(1);
			expect(await redis.hGet(keys[1]!, 'op1')).toBe('{"status":"accepted"}');
			expect(
				await commit().then(
					() => '',
					(error) => error.message,
				),
			).toContain('already committed');
			expect(await redis.xLen(keys[2]!)).toBe(1);
			// Another writer cannot append from a stale checkpoint.
			data.id = '1001-0';
			expect(
				await commit().then(
					() => '',
					(error) => error.message,
				),
			).toContain('out of date');
			expect(await redis.xLen(keys[0]!)).toBe(1);
		} finally {
			if (!keys.every((key) => key.startsWith(prefix)))
				throw new Error('Invalid test namespace');
			await redis.del(keys);
			await redis.quit();
		}
	},
	15_000,
);
