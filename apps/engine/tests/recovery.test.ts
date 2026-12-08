import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { bufferedXAdd } from '../src/infrastructure/recovery/outbox';

process.env.SNAPSHOT_VERSION = 'recovery-test';
const queued: any[] = [];
const committed: any[] = [];
const publications: any[] = [];
let generated = '0-0';
let groupCursor = '0-0';
const compare = (a: string, b: string) => {
	const [am, as = '0'] = a.split('-').map(BigInt);
	const [bm, bs = '0'] = b.split('-').map(BigInt);
	return am! < bm! ? -1 : am! > bm! ? 1 : as < bs ? -1 : as > bs ? 1 : 0;
};
const fakeRedis = {
	withCommandOptions() {
		return this;
	},
	xRange: async (
		key: string,
		start: string,
		_end: string,
		options: { COUNT: number },
	) =>
		(key === 'engine' ? queued : committed)
			.filter((e) => compare(e.id, start.slice(1)) > 0)
			.slice(0, options.COUNT),
	xInfoStream: async () => ({
		'last-generated-id': generated,
		'max-deleted-entry-id': '0-0',
	}),
	xAck: async () => 1,
	xPendingRange: async () => [],
	xGroupSetId: async (_key: string, _group: string, id: string) => {
		groupCursor = id;
	},
	eval: async (_script: string, options: { arguments: string[] }) => {
		const data = JSON.parse(options.arguments[0]!);
		committed.push({
			id: data.id,
			message: { previousId: data.previousId, state: data.state },
		});
		for (const item of data.outbound)
			publications.push({ key: item.stream, message: item.payload });
		return data.id;
	},
};
mock.module('../src/infrastructure/redis/client', () => ({
	client: fakeRedis,
	publisher: {
		xAdd: (key: string, id: string, message: Record<string, string>) =>
			bufferedXAdd(
				async () => {
					publications.push({ key, message });
					return '1-0';
				},
				key,
				id,
				message,
			),
	},
}));
const {
	balances,
	orderbooks,
	positions,
	fillsByMarket,
	userVolumes,
	liquidationHistory,
} = await import('../src/domain/orderbook');
const { setLastProcessedId, getLastProcessedId } =
	await import('../src/infrastructure/redis/engineQueue/constants');
const { captureEngineState, restoreEngineState } =
	await import('../src/infrastructure/snapshot/state');
const { expirationReason } =
	await import('../src/infrastructure/recovery/policy');
const { executeAndCommit } =
	await import('../src/infrastructure/recovery/processor');
const { commitToRedis } =
	await import('../src/infrastructure/recovery/journal');
const { replayFromLastProcessedId } =
	await import('../src/infrastructure/redis/engineQueue/replayEngineQueue');

function deposit(id: string, submitted: number) {
	return {
		id,
		message: {
			messageType: 'onramp' as const,
			loopbackId: id,
			userId: 'u1',
			amount: '100',
			depositAmount: '100',
			submittedAt: String(submitted),
			expiresAt: String(submitted + 10_000),
		},
	};
}

describe('Command deadlines and committed recovery', () => {
	beforeEach(() => {
		balances.clear();
		orderbooks.length = 0;
		positions.clear();
		fillsByMarket.clear();
		userVolumes.clear();
		liquidationHistory.length = 0;
		setLastProcessedId(null);
		queued.length = committed.length = publications.length = 0;
		generated = groupCursor = '0-0';
	});

	test('expired deposit is recorded as rejected without crediting money', async () => {
		await executeAndCommit(
			deposit('1000-0', 1000),
			commitToRedis,
			() => 11_000,
		);
		expect(balances.has('u1')).toBe(false);
		expect(publications[0].message.message).toBe('Operation expired');
		expect(getLastProcessedId()).toBe('1000-0');
	});

	test('market and limit submissions expire at the exact deadline; cancellation never expires', () => {
		for (const type of ['market', 'limit'] as const) {
			const order = {
				messageType: 'create_order' as const,
				type,
				userId: 'u1',
				orderId: 'o1',
				marketId: 'm1',
				side: 'buy' as const,
				qty: '1',
				price: '100',
				expiresAt: '11000',
				submittedAt: '1000',
			};
			expect(expirationReason(order, '1000-0', 10_999)).toBeNull();
			expect(expirationReason(order, '1000-0', 11_000)).toBe(
				'Operation expired',
			);
		}
		expect(
			expirationReason(
				{
					messageType: 'cancel_order',
					userId: 'u1',
					orderId: 'o1',
					marketId: 'm1',
				},
				'1000-0',
				90_000,
			),
		).toBeNull();
	});

	test('expired admin commands and old producers use the same ten-second execution deadline', () => {
		expect(
			expirationReason(
				{
					messageType: 'create_market',
					marketId: 'm1',
					symbol: 'BTC',
					feeds: [],
				},
				'1000-0',
				11_000,
			),
		).toBe('Operation expired');
	});

	test('stale, future, invalid, and out-of-order oracle ticks do not run', () => {
		const tick = {
			messageType: 'market_update' as const,
			marketId: 'm1',
			indexPrice: '100',
			updatedAt: new Date(1000).toISOString(),
		};
		expect(expirationReason(tick, '1000-0', 11_000)).toBe('Operation expired');
		expect(expirationReason(tick, '1000-0', 999)).toBe('Operation expired');
		expect(
			expirationReason({ ...tick, updatedAt: 'invalid' }, '1000-0', 1000),
		).toBe('Operation expired');
		orderbooks.push({ marketId: 'm1', lastIndexUpdatedAt: 1000 } as any);
		expect(expirationReason(tick, '1000-0', 1001)).toBe(
			'Out-of-order oracle update',
		);
	});

	test('publication waits for commit, and recovery restores a completed deposit rather than crediting twice', async () => {
		const command = deposit('1000-0', 1000);
		await executeAndCommit(
			command,
			async (record) => {
				expect(publications.length).toBe(0);
				await commitToRedis(record);
			},
			() => 1001,
		);
		expect(balances.get('u1')?.available).toBe('100');
		expect(publications.length).toBe(1);
		balances.clear();
		setLastProcessedId(null);
		queued.push({ id: command.id, message: command.message });
		generated = command.id;
		await replayFromLastProcessedId();
		expect(balances.get('u1')?.available).toBe('100');
		expect(committed.length).toBe(1);
		expect(publications.length).toBe(1);
		expect(groupCursor).toBe(command.id);
	});

	test('recovery preserves a completed command even after its deadline', async () => {
		await executeAndCommit(deposit('1000-0', 1000), commitToRedis, () => 1001);
		balances.clear();
		setLastProcessedId(null);
		generated = '1000-0';
		await replayFromLastProcessedId();
		expect(balances.get('u1')?.available).toBe('100');
	});

	test('a valid snapshot can lead the surviving stream tail after historic XDEL', async () => {
		balances.set('u1', { available: '5000', locked: '0' });
		setLastProcessedId('9000-0');
		generated = '9000-0';
		queued.push({ id: '1000-0', message: {} });
		await replayFromLastProcessedId();
		expect(balances.get('u1')?.available).toBe('5000');
		expect(groupCursor).toBe('9000-0');
	});

	test('startup executes an old cancellation but expires an unexecuted deposit', async () => {
		queued.push({
			id: '1000-0',
			message: {
				...deposit('1000-0', 1000).message,
				messageType: 'cancel_order',
				marketId: 'm1',
				orderId: 'o1',
			},
		});
		queued.push({ id: '1001-0', message: deposit('1001-0', 1000).message });
		generated = '1001-0';
		await replayFromLastProcessedId();
		expect(publications[0].message.message).toBe('Market not found in engine');
		expect(publications[1].message.message).toBe('Operation expired');
		expect(balances.size).toBe(0);
	});

	test('snapshot state is detached from nested live orders and restores resting quantities and exact fill identities', () => {
		orderbooks.push({
			marketId: 'm1',
			bids: new Map([
				[
					'100',
					{
						availableQty: '2',
						openOrders: [{ originalOrderId: 'o1', qty: '2', filledQty: '0' }],
					},
				],
			]),
			asks: new Map(),
		} as any);
		fillsByMarket.set('m1', [{ id: 'original-fill', timestamp: 12345 }] as any);
		const saved = captureEngineState('1000-0');
		orderbooks[0]!.bids.get('100')!.openOrders[0]!.filledQty = '2';
		restoreEngineState(saved);
		expect(orderbooks[0]!.bids.get('100')!.openOrders[0]!.filledQty).toBe('0');
		expect(fillsByMarket.get('m1')![0]!.id).toBe('original-fill');
		expect(fillsByMarket.get('m1')![0]!.timestamp).toBe(12345);
	});

	test('recovery restores actual resting orders, trades, and oracle risk effects without generating new fills', async () => {
		const now = Date.now();
		const messages = [
			{
				messageType: 'create_market',
				marketId: 'm1',
				symbol: 'BTC_USDC',
				feeds: [],
			},
			{ messageType: 'onramp', userId: 'u1', amount: '10000' },
			{ messageType: 'onramp', userId: 'u2', amount: '10000' },
			{
				messageType: 'market_update',
				marketId: 'm1',
				indexPrice: '100',
				updatedAt: new Date(now).toISOString(),
			},
			{
				messageType: 'create_order',
				type: 'limit',
				marketId: 'm1',
				userId: 'u1',
				orderId: 'buy-1',
				qty: '2',
				side: 'buy',
				price: '100',
				leverage: '10',
				time_in_force: 'gtc',
			},
			{
				messageType: 'create_order',
				type: 'market',
				marketId: 'm1',
				userId: 'u2',
				orderId: 'sell-1',
				qty: '1',
				side: 'sell',
				leverage: '10',
				time_in_force: 'ioc',
			},
			{
				messageType: 'market_update',
				marketId: 'm1',
				indexPrice: '80',
				updatedAt: new Date(now + 1).toISOString(),
			},
		];
		for (const [index, message] of messages.entries()) {
			const id = `${now}-${index}`;
			await executeAndCommit(
				{ id, message: { ...message, loopbackId: id } as any },
				commitToRedis,
				() => now + 2,
			);
		}
		const state = captureEngineState(getLastProcessedId()!);
		expect(fillsByMarket.get('m1')!.length).toBeGreaterThan(0);
		expect(liquidationHistory.length).toBeGreaterThan(0);
		const published = publications.length;
		generated = state.lastProcessedId;
		setLastProcessedId(null);
		balances.clear();
		positions.clear();
		fillsByMarket.clear();
		orderbooks.length = 0;
		await replayFromLastProcessedId();
		const recovered = captureEngineState(getLastProcessedId()!);
		expect(recovered.balances).toEqual(state.balances);
		expect(recovered.positions).toEqual(state.positions);
		expect(recovered.fillsByMarket).toEqual(state.fillsByMarket);
		expect(recovered.liquidationHistory).toEqual(state.liquidationHistory);
		expect(recovered.feeVault).toEqual(state.feeVault);
		expect(recovered.insuranceFund).toEqual(state.insuranceFund);
		expect(recovered.orderbooks[0]!.bids).toEqual(state.orderbooks[0]!.bids);
		expect(publications.length).toBe(published);
	});

	test('unexpected commit failure restores memory and prevents advancing past the unresolved command', async () => {
		await expect(
			executeAndCommit(
				deposit('1000-0', 1000),
				async () => {
					throw new Error('Redis disconnected');
				},
				() => 1001,
			),
		).rejects.toThrow('Redis disconnected');
		expect(balances.size).toBe(0);
		expect(publications.length).toBe(0);
		expect(getLastProcessedId()).toBe('0-0');
		await expect(
			executeAndCommit(deposit('1001-0', 1000), commitToRedis, () => 1001),
		).rejects.toThrow('Redis disconnected');
	});
});
