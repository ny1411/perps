import {
	insertMarketTicksBatch,
	insertTradesBatch,
	type MarketTickInput,
	type SqlExecutor,
	type TradeInsertInput,
} from 'db/marketHistory';
import { prisma } from 'db';
import { createClient } from 'redis';

export const CLIENT_WS_STREAM_KEY = 'client-ws';
export const MARKET_HISTORY_CONSUMER_GROUP = 'backend-history';
export const DEFAULT_FLUSH_INTERVAL_MS = 1_000;
export const DEFAULT_MAX_BATCH_SIZE = 200;

export type ParsedMarketHistoryEvent =
	| { kind: 'tick'; tick: MarketTickInput }
	| { kind: 'trade'; trade: TradeInsertInput };

export interface StreamEntry {
	id: string;
	message: Record<string, string>;
}

function parseStreamEntryTimestampMs(entryId: string): number {
	const prefix = Number(entryId.split('-')[0]);
	return Number.isFinite(prefix) && prefix > 0 ? prefix : Date.now();
}

function resolveDateFromPayload(
	rawTime: unknown,
	fallbackEntryId: string,
): Date {
	if (typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime > 0) {
		return new Date(rawTime);
	}
	if (typeof rawTime === 'string' && rawTime.trim()) {
		const parsed = Date.parse(rawTime);
		if (Number.isFinite(parsed) && parsed > 0) {
			return new Date(parsed);
		}
	}
	return new Date(parseStreamEntryTimestampMs(fallbackEntryId));
}

export function parseClientWsStreamEntry(
	entry: StreamEntry,
): ParsedMarketHistoryEvent | null {
	const eventType = entry.message?.type;
	const rawData = entry.message?.data;
	if (!eventType || typeof rawData !== 'string') return null;

	// Ignore private user balance events; only market ticks and trades persist.
	if (eventType === 'user_snapshot') return null;

	let payload: Record<string, unknown>;
	try {
		payload = JSON.parse(rawData) as Record<string, unknown>;
	} catch {
		return null;
	}
	if (!payload || typeof payload !== 'object') return null;

	if (eventType === 'orderbook_snapshot') {
		const marketId =
			typeof payload.marketId === 'string' ? payload.marketId.trim() : '';
		const markPrice = Number(payload.markPrice);
		if (!marketId || !Number.isFinite(markPrice) || markPrice <= 0) {
			return null;
		}
		const rawIndex =
			payload.indexPrice !== null &&
			payload.indexPrice !== undefined &&
			payload.indexPrice !== ''
				? Number(payload.indexPrice)
				: null;
		const indexPrice =
			rawIndex !== null && Number.isFinite(rawIndex) && rawIndex > 0
				? rawIndex
				: null;
		const time = resolveDateFromPayload(
			payload.timestamp ?? payload.time,
			entry.id,
		);

		return {
			kind: 'tick',
			tick: {
				time,
				marketId,
				markPrice,
				indexPrice,
			},
		};
	}

	if (eventType === 'trade') {
		const id = typeof payload.id === 'string' ? payload.id.trim() : '';
		const marketId =
			typeof payload.marketId === 'string' ? payload.marketId.trim() : '';
		const symbol =
			typeof payload.symbol === 'string' ? payload.symbol.trim() : '';
		const price = Number(payload.price);
		const size = Number(payload.size);
		const side = payload.side === 'sell' ? 'sell' : 'buy';

		if (
			!id ||
			!marketId ||
			!symbol ||
			!Number.isFinite(price) ||
			price <= 0 ||
			!Number.isFinite(size) ||
			size <= 0
		) {
			return null;
		}

		return {
			kind: 'trade',
			trade: {
				id,
				time: resolveDateFromPayload(payload.time ?? payload.timestamp, entry.id),
				marketId,
				symbol,
				price,
				size,
				side,
			},
		};
	}

	return null;
}

export interface MarketHistoryBatcherDeps {
	insertTicks: (ticks: readonly MarketTickInput[]) => Promise<void>;
	insertTrades: (trades: readonly TradeInsertInput[]) => Promise<void>;
	ackEntries: (ids: readonly string[]) => Promise<void>;
	flushIntervalMs?: number;
	maxBatchSize?: number;
}

export class MarketHistoryBatcher {
	private ticks: MarketTickInput[] = [];
	private trades: TradeInsertInput[] = [];
	private ackIds: string[] = [];
	private lastFlushMs: number;
	private readonly flushIntervalMs: number;
	private readonly maxBatchSize: number;

	constructor(
		private readonly deps: MarketHistoryBatcherDeps,
		nowMs = Date.now(),
	) {
		this.lastFlushMs = nowMs;
		this.flushIntervalMs = deps.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
		this.maxBatchSize = deps.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE;
	}

	public add(entry: StreamEntry): void {
		const parsed = parseClientWsStreamEntry(entry);
		if (parsed?.kind === 'tick') {
			this.ticks.push(parsed.tick);
		} else if (parsed?.kind === 'trade') {
			this.trades.push(parsed.trade);
		}
		this.ackIds.push(entry.id);
	}

	public hasPending(): boolean {
		return this.ackIds.length > 0;
	}

	public pendingCounts(): { ticks: number; trades: number; acks: number } {
		return {
			ticks: this.ticks.length,
			trades: this.trades.length,
			acks: this.ackIds.length,
		};
	}

	public shouldFlush(nowMs = Date.now()): boolean {
		if (this.ackIds.length === 0) return false;
		if (this.ackIds.length >= this.maxBatchSize) return true;
		return nowMs - this.lastFlushMs >= this.flushIntervalMs;
	}

	public async flush(nowMs = Date.now()): Promise<boolean> {
		if (this.ackIds.length === 0) {
			this.lastFlushMs = nowMs;
			return false;
		}

		// Retain batch items if DB insertion fails so the next attempt retries before xAck.
		await Promise.all([
			this.deps.insertTicks(this.ticks),
			this.deps.insertTrades(this.trades),
		]);
		await this.deps.ackEntries(this.ackIds);

		this.ticks = [];
		this.trades = [];
		this.ackIds = [];
		this.lastFlushMs = nowMs;
		return true;
	}
}

export async function ensureMarketHistoryConsumerGroup(connection: {
	xGroupCreate: (
		key: string,
		group: string,
		id: string,
		options?: { MKSTREAM?: boolean },
	) => Promise<unknown>;
}) {
	try {
		await connection.xGroupCreate(
			CLIENT_WS_STREAM_KEY,
			MARKET_HISTORY_CONSUMER_GROUP,
			'0-0',
			{ MKSTREAM: true },
		);
	} catch (error) {
		if (!(error instanceof Error) || !error.message.includes('BUSYGROUP')) {
			throw error;
		}
	}
}

export async function consumeMarketHistoryLoop(options?: {
	redisUrl?: string;
	db?: SqlExecutor;
}) {
	const redisUrl = options?.redisUrl ?? process.env.REDIS_URL;
	const db = options?.db ?? (prisma as unknown as SqlExecutor);
	const connection = await createClient(
		redisUrl ? { url: redisUrl } : undefined,
	)
		.on('error', (error) =>
			console.error('Market history Redis consumer error:', error),
		)
		.connect();

	await ensureMarketHistoryConsumerGroup(connection);

	const batcher = new MarketHistoryBatcher({
		insertTicks: (ticks) => insertMarketTicksBatch(db, ticks),
		insertTrades: (trades) => insertTradesBatch(db, trades),
		ackEntries: async (ids) => {
			if (ids.length === 0) return;
			await connection.xAck(
				CLIENT_WS_STREAM_KEY,
				MARKET_HISTORY_CONSUMER_GROUP,
				[...ids],
			);
		},
	});

	let drainingPending = true;

	while (true) {
		try {
			const readId = drainingPending ? '0' : '>';
			const response = await connection.xReadGroup(
				MARKET_HISTORY_CONSUMER_GROUP,
				MARKET_HISTORY_CONSUMER_GROUP,
				[{ key: CLIENT_WS_STREAM_KEY, id: readId }],
				drainingPending ? { COUNT: 100 } : { COUNT: 100, BLOCK: 250 },
			);

			const entries = response?.[0]?.messages ?? [];
			if (drainingPending && entries.length === 0) {
				drainingPending = false;
			} else {
				for (const entry of entries) {
					batcher.add({
						id: entry.id,
						message: entry.message as Record<string, string>,
					});
				}
			}

			if (
				(drainingPending && batcher.hasPending()) ||
				batcher.shouldFlush(Date.now())
			) {
				await batcher.flush(Date.now());
			}
		} catch (error) {
			console.error('Market history consumer flush/read error:', error);
			drainingPending = true;
			await new Promise((resolve) => setTimeout(resolve, 1_000));
		}
	}
}

if (!process.env.SKIP_ENGINE_REPLY_LOOP) {
	void consumeMarketHistoryLoop().catch((error) => {
		console.error('Market history consumer stopped:', error);
		process.exit(1);
	});
}
