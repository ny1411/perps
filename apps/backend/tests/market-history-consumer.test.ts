import { describe, expect, mock, test } from 'bun:test';

process.env.SKIP_ENGINE_REPLY_LOOP = '1';

const { MarketHistoryBatcher, parseClientWsStreamEntry } = await import(
	'../src/infrastructure/redis/marketHistoryConsumer'
);

describe('MarketHistoryConsumer parsing and batched persistence', () => {
	test('parses orderbook_snapshot ticks and trade fills while ignoring user_snapshot', () => {
		const tick = parseClientWsStreamEntry({
			id: '1798654800123-0',
			message: {
				type: 'orderbook_snapshot',
				data: JSON.stringify({
					marketId: 'mkt-sol',
					symbol: 'SOL_USDC',
					bids: { '58.6': { availableQty: '10' } },
					asks: { '58.7': { availableQty: '10' } },
					markPrice: '58.66',
					indexPrice: '58.64',
					timestamp: 1798654800500,
				}),
			},
		});

		expect(tick).toEqual({
			kind: 'tick',
			tick: {
				time: new Date(1798654800500),
				marketId: 'mkt-sol',
				markPrice: 58.66,
				indexPrice: 58.64,
			},
		});

		const trade = parseClientWsStreamEntry({
			id: '1798654801000-0',
			message: {
				type: 'trade',
				data: JSON.stringify({
					id: 'fill-1',
					marketId: 'mkt-sol',
					symbol: 'SOL_USDC',
					price: 58.65,
					size: 3.5,
					side: 'sell',
					time: '2026-12-30T18:20:01.000Z',
				}),
			},
		});

		expect(trade).toEqual({
			kind: 'trade',
			trade: {
				id: 'fill-1',
				time: new Date('2026-12-30T18:20:01.000Z'),
				marketId: 'mkt-sol',
				symbol: 'SOL_USDC',
				price: 58.65,
				size: 3.5,
				side: 'sell',
			},
		});

		expect(
			parseClientWsStreamEntry({
				id: '1798654802000-0',
				message: {
					type: 'user_snapshot',
					data: JSON.stringify({ userId: 'u-1', availableBalance: '100' }),
				},
			}),
		).toBeNull();
	});

	test('batches writes every 1000 ms and retains entries on DB failure until retry succeeds', async () => {
		const insertTicks = mock(async (_ticks: readonly any[]) => {});
		const insertTrades = mock(async (_trades: readonly any[]) => {});
		const ackEntries = mock(async (_ids: readonly string[]) => {});

		const batcher = new MarketHistoryBatcher(
			{
				insertTicks,
				insertTrades,
				ackEntries,
				flushIntervalMs: 1_000,
				maxBatchSize: 50,
			},
			1_000,
		);

		batcher.add({
			id: '1200-0',
			message: {
				type: 'orderbook_snapshot',
				data: JSON.stringify({
					marketId: 'mkt-sol',
					markPrice: '58.66',
					indexPrice: '58.64',
					timestamp: 1200,
				}),
			},
		});
		batcher.add({
			id: '1300-0',
			message: {
				type: 'trade',
				data: JSON.stringify({
					id: 'fill-99',
					marketId: 'mkt-sol',
					symbol: 'SOL_USDC',
					price: 58.7,
					size: 1.25,
					side: 'buy',
					time: new Date(1300).toISOString(),
				}),
			},
		});
		batcher.add({
			id: '1350-0',
			message: {
				type: 'user_snapshot',
				data: JSON.stringify({ userId: 'u-1' }),
			},
		});

		expect(batcher.shouldFlush(1_900)).toBe(false);
		expect(batcher.shouldFlush(2_000)).toBe(true);

		insertTrades.mockRejectedValueOnce(new Error('Timescale temporarily down'));
		await expect(batcher.flush(2_000)).rejects.toThrow(
			'Timescale temporarily down',
		);
		expect(ackEntries).not.toHaveBeenCalled();
		expect(batcher.pendingCounts()).toEqual({ ticks: 1, trades: 1, acks: 3 });

		expect(await batcher.flush(2_500)).toBe(true);
		expect(insertTicks).toHaveBeenCalledTimes(2);
		expect(insertTrades).toHaveBeenCalledTimes(2);
		expect(ackEntries).toHaveBeenCalledWith(['1200-0', '1300-0', '1350-0']);
		expect(batcher.pendingCounts()).toEqual({ ticks: 0, trades: 0, acks: 0 });
	});
});
