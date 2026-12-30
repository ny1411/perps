export type CandleTimeframe = '1s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1D';

export interface SqlExecutor {
	$queryRawUnsafe: <T = unknown>(
		query: string,
		...values: unknown[]
	) => Promise<T>;
	$executeRawUnsafe: (query: string, ...values: unknown[]) => Promise<unknown>;
}

export interface MarketTickInput {
	time: Date;
	marketId: string;
	markPrice: number;
	indexPrice: number | null;
}

export interface TradeInsertInput {
	id: string;
	time: Date;
	marketId: string;
	symbol: string;
	price: number;
	size: number;
	side: 'buy' | 'sell';
}

export interface PublicTradeRecord {
	id: string;
	marketId: string;
	symbol: string;
	price: number;
	size: number;
	side: 'buy' | 'sell';
	time: string;
}

export interface CandleBarRecord {
	time: number;
	open: number;
	high: number;
	low: number;
	close: number;
	volume: number;
}

export interface MarketSparklineSummary {
	priceHistory: number[];
	change24h: number | null;
	volume24h: number;
}

const AGGREGATE_VIEWS: Record<
	Exclude<CandleTimeframe, '1s'>,
	{ markView: string; tradeView: string; maxAgeMs: number | null }
> = {
	'1m': {
		markView: 'mark_candles_1m',
		tradeView: 'trade_candles_1m',
		maxAgeMs: 30 * 24 * 60 * 60 * 1000,
	},
	'5m': {
		markView: 'mark_candles_5m',
		tradeView: 'trade_candles_5m',
		maxAgeMs: null,
	},
	'15m': {
		markView: 'mark_candles_15m',
		tradeView: 'trade_candles_15m',
		maxAgeMs: null,
	},
	'1h': {
		markView: 'mark_candles_1h',
		tradeView: 'trade_candles_1h',
		maxAgeMs: null,
	},
	'4h': {
		markView: 'mark_candles_4h',
		tradeView: 'trade_candles_4h',
		maxAgeMs: null,
	},
	'1D': {
		markView: 'mark_candles_1d',
		tradeView: 'trade_candles_1d',
		maxAgeMs: null,
	},
};

export const SUPPORTED_CANDLE_TIMEFRAMES: readonly CandleTimeframe[] = [
	'1s',
	'1m',
	'5m',
	'15m',
	'1h',
	'4h',
	'1D',
];

export function isSupportedCandleTimeframe(
	value: unknown,
): value is CandleTimeframe {
	return (
		typeof value === 'string' &&
		(SUPPORTED_CANDLE_TIMEFRAMES as readonly string[]).includes(value)
	);
}

export async function insertMarketTicksBatch(
	db: SqlExecutor,
	ticks: readonly MarketTickInput[],
): Promise<void> {
	if (ticks.length === 0) return;

	// Deduplicate within the batch by (marketId, timestamp ms) so UNNEST stays deterministic.
	const deduped = new Map<string, MarketTickInput>();
	for (const tick of ticks) {
		if (
			!tick.marketId ||
			!(tick.time instanceof Date) ||
			Number.isNaN(tick.time.getTime()) ||
			!Number.isFinite(tick.markPrice) ||
			tick.markPrice <= 0
		) {
			continue;
		}
		deduped.set(`${tick.marketId}:${tick.time.getTime()}`, tick);
	}
	if (deduped.size === 0) return;

	const marketIds: string[] = [];
	const times: Date[] = [];
	const markPrices: number[] = [];
	const indexPrices: Array<number | null> = [];

	for (const tick of deduped.values()) {
		marketIds.push(tick.marketId);
		times.push(tick.time);
		markPrices.push(tick.markPrice);
		indexPrices.push(
			tick.indexPrice !== null &&
				Number.isFinite(tick.indexPrice) &&
				tick.indexPrice > 0
				? tick.indexPrice
				: null,
		);
	}

	await db.$executeRawUnsafe(
		`INSERT INTO "market_ticks" ("market_id", "time", "mark_price", "index_price")
		 SELECT * FROM UNNEST(
			$1::text[],
			$2::timestamptz[],
			$3::double precision[],
			$4::double precision[]
		 )
		 ON CONFLICT ("market_id", "time") DO NOTHING`,
		marketIds,
		times,
		markPrices,
		indexPrices,
	);
}

export async function insertTradesBatch(
	db: SqlExecutor,
	trades: readonly TradeInsertInput[],
): Promise<void> {
	if (trades.length === 0) return;

	const deduped = new Map<string, TradeInsertInput>();
	for (const trade of trades) {
		if (
			!trade.id ||
			!trade.marketId ||
			!trade.symbol ||
			!(trade.time instanceof Date) ||
			Number.isNaN(trade.time.getTime()) ||
			!Number.isFinite(trade.price) ||
			trade.price <= 0 ||
			!Number.isFinite(trade.size) ||
			trade.size <= 0
		) {
			continue;
		}
		deduped.set(`${trade.id}:${trade.time.getTime()}`, trade);
	}
	if (deduped.size === 0) return;

	const ids: string[] = [];
	const times: Date[] = [];
	const marketIds: string[] = [];
	const symbols: string[] = [];
	const prices: number[] = [];
	const sizes: number[] = [];
	const sides: string[] = [];

	for (const trade of deduped.values()) {
		ids.push(trade.id);
		times.push(trade.time);
		marketIds.push(trade.marketId);
		symbols.push(trade.symbol);
		prices.push(trade.price);
		sizes.push(trade.size);
		sides.push(trade.side === 'sell' ? 'sell' : 'buy');
	}

	await db.$executeRawUnsafe(
		`INSERT INTO "trades" ("id", "time", "market_id", "symbol", "price", "size", "side")
		 SELECT * FROM UNNEST(
			$1::text[],
			$2::timestamptz[],
			$3::text[],
			$4::text[],
			$5::double precision[],
			$6::double precision[],
			$7::text[]
		 )
		 ON CONFLICT ("id", "time") DO NOTHING`,
		ids,
		times,
		marketIds,
		symbols,
		prices,
		sizes,
		sides,
	);
}

export async function queryMarketTrades(
	db: SqlExecutor,
	options: { marketId: string; limit?: number },
): Promise<PublicTradeRecord[]> {
	const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 50)), 200);
	const rows = await db.$queryRawUnsafe<
		Array<{
			id: string;
			market_id: string;
			symbol: string;
			price: number | string;
			size: number | string;
			side: string;
			time: Date | string;
		}>
	>(
		`SELECT "id", "market_id", "symbol", "price", "size", "side", "time"
		 FROM "trades"
		 WHERE "market_id" = $1
		 ORDER BY "time" DESC
		 LIMIT $2`,
		options.marketId,
		limit,
	);

	return rows.map((row) => ({
		id: String(row.id),
		marketId: String(row.market_id),
		symbol: String(row.symbol),
		price: Number(row.price),
		size: Number(row.size),
		side: row.side === 'sell' ? 'sell' : 'buy',
		time:
			row.time instanceof Date
				? row.time.toISOString()
				: new Date(row.time).toISOString(),
	}));
}

export async function queryMarketCandles(
	db: SqlExecutor,
	options: {
		marketId: string;
		timeframe: CandleTimeframe;
		from?: Date;
		to?: Date;
		limit?: number;
		nowMs?: number;
	},
): Promise<CandleBarRecord[]> {
	const nowMs = options.nowMs ?? Date.now();
	const toDate = options.to ?? new Date(nowMs);
	const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 300)), 1000);

	if (options.timeframe === '1s') {
		const minWindowDate = new Date(nowMs - 24 * 60 * 60 * 1000);
		const fromDate =
			options.from && options.from.getTime() > minWindowDate.getTime()
				? options.from
				: minWindowDate;
		if (fromDate.getTime() > toDate.getTime()) return [];

		const rows = await db.$queryRawUnsafe<
			Array<{
				time: number | bigint | string;
				open: number | string;
				high: number | string;
				low: number | string;
				close: number | string;
				volume: number | string;
			}>
		>(
			`WITH mark_bars AS (
				SELECT
					time_bucket('1 second', "time") AS "bucket",
					first("mark_price", "time") AS "open",
					max("mark_price") AS "high",
					min("mark_price") AS "low",
					last("mark_price", "time") AS "close"
				FROM "market_ticks"
				WHERE "market_id" = $1
					AND "time" >= $2
					AND "time" <= $3
				GROUP BY 1
			),
			trade_bars AS (
				SELECT
					time_bucket('1 second', "time") AS "bucket",
					first("price", "time") AS "open",
					max("price") AS "high",
					min("price") AS "low",
					last("price", "time") AS "close",
					sum("size") AS "volume"
				FROM "trades"
				WHERE "market_id" = $1
					AND "time" >= $2
					AND "time" <= $3
				GROUP BY 1
			)
			SELECT
				EXTRACT(EPOCH FROM COALESCE(t."bucket", m."bucket"))::bigint AS "time",
				COALESCE(t."open", m."open") AS "open",
				COALESCE(t."high", m."high") AS "high",
				COALESCE(t."low", m."low") AS "low",
				COALESCE(t."close", m."close") AS "close",
				COALESCE(t."volume", 0)::double precision AS "volume"
			FROM mark_bars m
			FULL OUTER JOIN trade_bars t ON m."bucket" = t."bucket"
			ORDER BY 1 DESC
			LIMIT $4`,
			options.marketId,
			fromDate,
			toDate,
			limit,
		);

		return rows
			.map((row) => ({
				time: Number(row.time),
				open: Number(row.open),
				high: Number(row.high),
				low: Number(row.low),
				close: Number(row.close),
				volume: Number(row.volume),
			}))
			.reverse();
	}

	const spec = AGGREGATE_VIEWS[options.timeframe];
	const minAllowedFrom =
		spec.maxAgeMs !== null ? new Date(nowMs - spec.maxAgeMs) : null;

	let effectiveFrom = options.from ?? minAllowedFrom;
	if (
		minAllowedFrom &&
		effectiveFrom &&
		effectiveFrom.getTime() < minAllowedFrom.getTime()
	) {
		effectiveFrom = minAllowedFrom;
	}
	if (effectiveFrom && effectiveFrom.getTime() > toDate.getTime()) {
		return [];
	}

	const params: unknown[] = [options.marketId, toDate, limit];
	const fromClause = effectiveFrom
		? `AND "bucket" >= $${params.push(effectiveFrom)}`
		: '';

	const rows = await db.$queryRawUnsafe<
		Array<{
			time: number | bigint | string;
			open: number | string;
			high: number | string;
			low: number | string;
			close: number | string;
			volume: number | string;
		}>
	>(
		`WITH mark_bars AS (
			SELECT "bucket", "open", "high", "low", "close"
			FROM "${spec.markView}"
			WHERE "market_id" = $1
				AND "bucket" <= $2
				${fromClause}
		),
		trade_bars AS (
			SELECT "bucket", "open", "high", "low", "close", "volume"
			FROM "${spec.tradeView}"
			WHERE "market_id" = $1
				AND "bucket" <= $2
				${fromClause}
		)
		SELECT
			EXTRACT(EPOCH FROM COALESCE(t."bucket", m."bucket"))::bigint AS "time",
			COALESCE(t."open", m."open") AS "open",
			COALESCE(t."high", m."high") AS "high",
			COALESCE(t."low", m."low") AS "low",
			COALESCE(t."close", m."close") AS "close",
			COALESCE(t."volume", 0)::double precision AS "volume"
		FROM mark_bars m
		FULL OUTER JOIN trade_bars t ON m."bucket" = t."bucket"
		ORDER BY 1 DESC
		LIMIT $3`,
		...params,
	);

	return rows
		.map((row) => ({
			time: Number(row.time),
			open: Number(row.open),
			high: Number(row.high),
			low: Number(row.low),
			close: Number(row.close),
			volume: Number(row.volume),
		}))
		.reverse();
}

export async function queryMarketSparklines(
	db: SqlExecutor,
	marketIds: readonly string[],
	nowMs = Date.now(),
): Promise<Record<string, MarketSparklineSummary>> {
	if (marketIds.length === 0) return {};

	const since = new Date(nowMs - 24 * 60 * 60 * 1000);
	const rows = await db.$queryRawUnsafe<
		Array<{
			market_id: string;
			bucket: Date | string;
			open: number | string;
			close: number | string;
			volume: number | string;
		}>
	>(
		`WITH mark_1h AS (
			SELECT "market_id", "bucket", "open", "close"
			FROM "mark_candles_1h"
			WHERE "market_id" = ANY($1::text[])
				AND "bucket" >= $2
		),
		trade_1h AS (
			SELECT "market_id", "bucket", "open", "close", "volume"
			FROM "trade_candles_1h"
			WHERE "market_id" = ANY($1::text[])
				AND "bucket" >= $2
		)
		SELECT
			COALESCE(t."market_id", m."market_id") AS "market_id",
			COALESCE(t."bucket", m."bucket") AS "bucket",
			COALESCE(t."open", m."open") AS "open",
			COALESCE(t."close", m."close") AS "close",
			COALESCE(t."volume", 0)::double precision AS "volume"
		FROM mark_1h m
		FULL OUTER JOIN trade_1h t
			ON m."market_id" = t."market_id" AND m."bucket" = t."bucket"
		ORDER BY 1 ASC, 2 ASC`,
		[...marketIds],
		since,
	);

	const grouped = new Map<
		string,
		Array<{ open: number; close: number; volume: number }>
	>();
	for (const row of rows) {
		const id = String(row.market_id);
		const list = grouped.get(id) ?? [];
		list.push({
			open: Number(row.open),
			close: Number(row.close),
			volume: Number(row.volume),
		});
		grouped.set(id, list);
	}

	const result: Record<string, MarketSparklineSummary> = {};
	for (const marketId of marketIds) {
		const bars = grouped.get(marketId) ?? [];
		if (bars.length === 0) {
			result[marketId] = {
				priceHistory: [],
				change24h: null,
				volume24h: 0,
			};
			continue;
		}
		const tail = bars.slice(-24);
		const firstOpen = tail[0]!.open;
		const lastClose = tail[tail.length - 1]!.close;
		const change24h =
			firstOpen > 0 ? ((lastClose - firstOpen) / firstOpen) * 100 : null;
		const volume24h = bars.reduce(
			(sum, b) => sum + (Number.isFinite(b.volume) ? b.volume : 0),
			0,
		);
		result[marketId] = {
			priceHistory: tail.map((b) => b.close),
			change24h,
			volume24h,
		};
	}

	return result;
}
