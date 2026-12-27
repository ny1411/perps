import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
	balances,
	fillsByMarket,
	liquidationHistory,
	orderbooks,
	positions,
	userVolumes,
} from '../src/domain/orderbook';
import { setLastProcessedId } from '../src/infrastructure/redis/engineQueue/constants';
import {
	captureEngineState,
	restoreEngineState,
} from '../src/infrastructure/snapshot/state';

describe('Snapshot state recovery', () => {
	const prevSnapVer = process.env.SNAPSHOT_VERSION;

	beforeEach(() => {
		process.env.SNAPSHOT_VERSION = 'recovery-test';
		balances.clear();
		orderbooks.length = 0;
		positions.clear();
		fillsByMarket.clear();
		userVolumes.clear();
		liquidationHistory.length = 0;
		setLastProcessedId(null);
	});

	afterEach(() => {
		if (prevSnapVer === undefined) {
			delete process.env.SNAPSHOT_VERSION;
		} else {
			process.env.SNAPSHOT_VERSION = prevSnapVer;
		}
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
});
