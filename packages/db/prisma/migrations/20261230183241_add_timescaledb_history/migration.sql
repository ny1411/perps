-- CreateTable
CREATE TABLE "market_ticks" (
    "time" TIMESTAMPTZ(6) NOT NULL,
    "market_id" TEXT NOT NULL,
    "mark_price" DOUBLE PRECISION NOT NULL,
    "index_price" DOUBLE PRECISION,

    CONSTRAINT "market_ticks_pkey" PRIMARY KEY ("market_id","time")
);

-- CreateTable
CREATE TABLE "trades" (
    "id" TEXT NOT NULL,
    "time" TIMESTAMPTZ(6) NOT NULL,
    "market_id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "size" DOUBLE PRECISION NOT NULL,
    "side" TEXT NOT NULL,

    CONSTRAINT "trades_pkey" PRIMARY KEY ("id","time")
);

-- CreateIndex
CREATE INDEX "market_ticks_market_id_time_idx" ON "market_ticks"("market_id", "time" DESC);

-- CreateIndex
CREATE INDEX "trades_market_id_time_idx" ON "trades"("market_id", "time" DESC);

-- TimescaleDB extension and hypertables
CREATE EXTENSION IF NOT EXISTS timescaledb;

SELECT create_hypertable('market_ticks', by_range('time', INTERVAL '1 hour'), migrate_data => true);
SELECT create_hypertable('trades', by_range('time', INTERVAL '1 day'), migrate_data => true);

ALTER TABLE "trades" SET (
    timescaledb.compress,
    timescaledb.compress_segmentby = 'market_id',
    timescaledb.compress_orderby = 'time DESC'
);

SELECT add_compression_policy('trades', INTERVAL '7 days', if_not_exists => true);
SELECT add_retention_policy('trades', INTERVAL '30 days', if_not_exists => true);
SELECT add_retention_policy('market_ticks', INTERVAL '1 day', if_not_exists => true);

-- Mark-price hierarchical continuous aggregates (1m -> 5m -> 15m -> 1h -> 4h -> 1D)
CREATE MATERIALIZED VIEW "mark_candles_1m"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '1 minute', "time") AS "bucket",
    "market_id",
    first("mark_price", "time") AS "open",
    max("mark_price") AS "high",
    min("mark_price") AS "low",
    last("mark_price", "time") AS "close"
FROM "market_ticks"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "mark_candles_5m"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '5 minutes', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close"
FROM "mark_candles_1m"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "mark_candles_15m"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '15 minutes', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close"
FROM "mark_candles_5m"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "mark_candles_1h"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '1 hour', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close"
FROM "mark_candles_15m"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "mark_candles_4h"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '4 hours', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close"
FROM "mark_candles_1h"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "mark_candles_1d"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '1 day', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close"
FROM "mark_candles_4h"
GROUP BY 1, "market_id"
WITH NO DATA;

-- Matched-trade hierarchical continuous aggregates (1m -> 5m -> 15m -> 1h -> 4h -> 1D)
CREATE MATERIALIZED VIEW "trade_candles_1m"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '1 minute', "time") AS "bucket",
    "market_id",
    first("price", "time") AS "open",
    max("price") AS "high",
    min("price") AS "low",
    last("price", "time") AS "close",
    sum("size") AS "volume"
FROM "trades"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "trade_candles_5m"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '5 minutes', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close",
    sum("volume") AS "volume"
FROM "trade_candles_1m"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "trade_candles_15m"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '15 minutes', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close",
    sum("volume") AS "volume"
FROM "trade_candles_5m"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "trade_candles_1h"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '1 hour', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close",
    sum("volume") AS "volume"
FROM "trade_candles_15m"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "trade_candles_4h"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '4 hours', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close",
    sum("volume") AS "volume"
FROM "trade_candles_1h"
GROUP BY 1, "market_id"
WITH NO DATA;

CREATE MATERIALIZED VIEW "trade_candles_1d"
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    time_bucket(INTERVAL '1 day', "bucket") AS "bucket",
    "market_id",
    first("open", "bucket") AS "open",
    max("high") AS "high",
    min("low") AS "low",
    last("close", "bucket") AS "close",
    sum("volume") AS "volume"
FROM "trade_candles_4h"
GROUP BY 1, "market_id"
WITH NO DATA;

-- Refresh policies (every start_offset is strictly inside its parent retention window)
SELECT add_continuous_aggregate_policy('mark_candles_1m', start_offset => INTERVAL '2 hours', end_offset => INTERVAL '1 minute', schedule_interval => INTERVAL '1 minute', if_not_exists => true);
SELECT add_continuous_aggregate_policy('mark_candles_5m', start_offset => INTERVAL '6 hours', end_offset => INTERVAL '5 minutes', schedule_interval => INTERVAL '5 minutes', if_not_exists => true);
SELECT add_continuous_aggregate_policy('mark_candles_15m', start_offset => INTERVAL '12 hours', end_offset => INTERVAL '15 minutes', schedule_interval => INTERVAL '15 minutes', if_not_exists => true);
SELECT add_continuous_aggregate_policy('mark_candles_1h', start_offset => INTERVAL '1 day', end_offset => INTERVAL '1 hour', schedule_interval => INTERVAL '15 minutes', if_not_exists => true);
SELECT add_continuous_aggregate_policy('mark_candles_4h', start_offset => INTERVAL '2 days', end_offset => INTERVAL '4 hours', schedule_interval => INTERVAL '1 hour', if_not_exists => true);
SELECT add_continuous_aggregate_policy('mark_candles_1d', start_offset => INTERVAL '4 days', end_offset => INTERVAL '1 day', schedule_interval => INTERVAL '1 hour', if_not_exists => true);

SELECT add_continuous_aggregate_policy('trade_candles_1m', start_offset => INTERVAL '2 hours', end_offset => INTERVAL '1 minute', schedule_interval => INTERVAL '1 minute', if_not_exists => true);
SELECT add_continuous_aggregate_policy('trade_candles_5m', start_offset => INTERVAL '6 hours', end_offset => INTERVAL '5 minutes', schedule_interval => INTERVAL '5 minutes', if_not_exists => true);
SELECT add_continuous_aggregate_policy('trade_candles_15m', start_offset => INTERVAL '12 hours', end_offset => INTERVAL '15 minutes', schedule_interval => INTERVAL '15 minutes', if_not_exists => true);
SELECT add_continuous_aggregate_policy('trade_candles_1h', start_offset => INTERVAL '1 day', end_offset => INTERVAL '1 hour', schedule_interval => INTERVAL '15 minutes', if_not_exists => true);
SELECT add_continuous_aggregate_policy('trade_candles_4h', start_offset => INTERVAL '2 days', end_offset => INTERVAL '4 hours', schedule_interval => INTERVAL '1 hour', if_not_exists => true);
SELECT add_continuous_aggregate_policy('trade_candles_1d', start_offset => INTERVAL '4 days', end_offset => INTERVAL '1 day', schedule_interval => INTERVAL '1 hour', if_not_exists => true);

-- Compression on all candle aggregates (1m drops after 30 days; 5m..1D stay permanently compressed)
ALTER MATERIALIZED VIEW "mark_candles_1m" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "mark_candles_5m" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "mark_candles_15m" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "mark_candles_1h" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "mark_candles_4h" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "mark_candles_1d" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');

ALTER MATERIALIZED VIEW "trade_candles_1m" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "trade_candles_5m" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "trade_candles_15m" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "trade_candles_1h" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "trade_candles_4h" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');
ALTER MATERIALIZED VIEW "trade_candles_1d" SET (timescaledb.compress = true, timescaledb.compress_segmentby = 'market_id', timescaledb.compress_orderby = 'bucket DESC');

SELECT add_compression_policy('mark_candles_1m', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('mark_candles_5m', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('mark_candles_15m', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('mark_candles_1h', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('mark_candles_4h', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('mark_candles_1d', INTERVAL '7 days', if_not_exists => true);

SELECT add_compression_policy('trade_candles_1m', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('trade_candles_5m', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('trade_candles_15m', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('trade_candles_1h', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('trade_candles_4h', INTERVAL '7 days', if_not_exists => true);
SELECT add_compression_policy('trade_candles_1d', INTERVAL '7 days', if_not_exists => true);

SELECT add_retention_policy('mark_candles_1m', INTERVAL '30 days', if_not_exists => true);
SELECT add_retention_policy('trade_candles_1m', INTERVAL '30 days', if_not_exists => true);
