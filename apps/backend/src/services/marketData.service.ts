import {
	queryMarketCandles,
	queryMarketSparklines,
	queryMarketTrades,
	type CandleBarRecord,
	type CandleTimeframe,
	type MarketSparklineSummary,
	type PublicTradeRecord,
	type SqlExecutor,
} from 'db/marketHistory';

export async function onPriceUpdateFromExchange(
	_marketId: string,
	_markPrice: string,
) {
	// liquidation and risk checks will consume engine market-data events later.
}

function hasRawSqlSupport(db: unknown): db is SqlExecutor {
	return (
		typeof db === 'object' &&
		db !== null &&
		typeof (db as SqlExecutor).$queryRawUnsafe === 'function'
	);
}

export async function fetchPublicMarketTrades(
	db: unknown,
	options: { marketId: string; limit?: number },
): Promise<PublicTradeRecord[]> {
	if (!hasRawSqlSupport(db)) return [];
	return queryMarketTrades(db, options);
}

export async function fetchPublicMarketCandles(
	db: unknown,
	options: {
		marketId: string;
		timeframe: CandleTimeframe;
		from?: Date;
		to?: Date;
		limit?: number;
		nowMs?: number;
	},
): Promise<CandleBarRecord[]> {
	if (!hasRawSqlSupport(db)) return [];
	return queryMarketCandles(db, options);
}

export async function fetchMarketSparklinesMap(
	db: unknown,
	marketIds: readonly string[],
	nowMs = Date.now(),
): Promise<Record<string, MarketSparklineSummary>> {
	if (!hasRawSqlSupport(db) || marketIds.length === 0) return {};
	try {
		return await queryMarketSparklines(db, marketIds, nowMs);
	} catch (error) {
		// Do not fail public /markets catalog rendering if Timescale views have no data yet.
		console.error('Failed to query market sparklines:', error);
		return {};
	}
}
