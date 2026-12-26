# `apps/ws` Layer Explanation

Living reference document built while reviewing the `apps/ws` market data indexer service.

---

## 1. Entrypoint & Market Manager (`apps/ws/index.ts`, `apps/ws/src/marketRunner.ts`)

### `publisher` (Redis Client vs. Redis Stream)

- In `apps/ws/index.ts` (lines 12-14), `publisher` is a `redis` client created and connected with `createClient().connect()`.
- `publisher` itself is not a stream.
- In `apps/ws/src/marketRunner.ts` (lines 234-235), `publisher.xAdd('engine', '*', payload)` appends each serialized `market_update` message to the Redis Stream named `engine`. The `'*'` argument lets Redis auto-generate the stream entry ID.

### `createMarketManager(publisher)`

- `apps/ws/index.ts` (line 16) passes `publisher` into `createMarketManager(publisher)`.
- `createMarketManager` accepts the narrow `StreamPublisher` type (`apps/ws/src/marketRunner.ts`, lines 20-26), which only requires an `xAdd(key, id, message)` method.
- Because of that interface, unit tests in `apps/ws/tests/price-index.test.ts` (lines 293-298) can pass an in-memory fake publisher instead of connecting to Redis.

### `syncMarkets()`

`syncMarkets()` (`apps/ws/index.ts`, lines 18-52) does **not** make exchange HTTP or WebSocket calls itself. It runs once at startup and again every `10,000` ms (`FEED_RETRY_INTERVAL_MS`, lines 54-55):

1. Queries PostgreSQL via `prisma.market.findMany` for every market (`id`, `slug`, `symbol`) and its `feeds` (`exchange`, `weight`, `httpsURL`, `wssURL`).
2. Filters out feeds whose `exchange` fails `isSupportedExchange(f.exchange)` and maps the result to `MarketWithFeeds[]`.
3. Passes that array to `manager.syncMarketsList(normalized)`.

**Concise framing:**

> Every 10 seconds, `syncMarkets()` reads all markets and their feeds from PostgreSQL, removes unsupported exchanges, and hands the list to `manager.syncMarketsList()`. The market manager reconciles running feeds with that list by starting new markets, stopping deleted markets, and restarting markets whose feed configuration changed. Starting a market is what opens exchange WebSockets and triggers HTTP snapshot fetches.

---

## 2. `getFeedSignature(market)` (`apps/ws/src/marketRunner.ts`, lines 43-49)

Generates a deterministic string key representing a market's feed configuration:

1. Copies `market.feeds` with `[...market.feeds]` so sorting does not mutate the input array.
2. Sorts the copy alphabetically by `exchange` using `localeCompare`.
3. Maps each feed to the tuple `[exchange, weight, httpsURL, wssURL]`.
4. Serializes the array of tuples with `JSON.stringify`.

### Why It Exists

- PostgreSQL does not guarantee row order across queries. Sorting prevents identical feeds returned in a different order from looking like a configuration change.
- In `startMarket(market)` (lines 184-190), the manager compares the new `configSignature` to `existing.configSignature`.
  - **Equal:** returns immediately without closing WebSockets or resetting timers.
  - **Different:** (feed added, removed, re-weighted, or URL changed) calls `stopMarket(market.id)` and starts the market again.

### Fields Excluded from the Signature

- `market.id` is already used as the key in the `runningMarkets` map.
- `market.slug` and `market.symbol` are omitted, so changing only `slug` or `symbol` in the database does not restart running feeds.

---

## 3. Exchange Spot Adapters (`apps/ws/src/adapters.ts`)

Isolates exchange-specific subscription frames and payload parsing behind a single contract.

### Interface & Helper

- `ExchangeSpotAdapter` (lines 4-8) defines three functions per exchange:
  - `buildSubscribeFrames(feed, symbol): string[]` — returns WebSocket JSON frames to send when a connection opens.
  - `parseWsTradePrice(rawData, expectedSymbol): string | null` — extracts one positive decimal price string from a raw WebSocket message, or `null`.
  - `parseHttpLastTradePrice(data): string | null` — extracts one positive decimal price string from a parsed HTTP JSON response, or `null`.
- `normalizePositivePrice(value)` (lines 10-14) returns `null` if `value` is not a string; otherwise it trims whitespace and returns the string only if `isPositiveDecimalString(trimmed)` passes.

### `binanceAdapter` (lines 16-60)

- `buildSubscribeFrames`: parses `feed.wssURL` with `new URL`.
  - If the URL already carries a stream (`url.searchParams.has('streams')` or pathname matching `/^\/ws\/[A-Za-z0-9]+@(trade|aggTrade)$/`), returns `[]` because Binance streams automatically on those URLs.
  - Otherwise returns one JSON frame subscribing to `${symbol.toLowerCase()}@trade` with `id: 1`.
- `parseWsTradePrice`:
  - Calls `JSON.parse(rawData)` directly without its own `try`/`catch` (`marketRunner.ts` handles JSON parse errors).
  - Unwraps `parsed.data` when `parsed.data` is a non-null object (Binance combined stream envelope); otherwise uses `parsed`.
  - Accepts only `msg.e === 'trade'` or `msg.e === 'aggTrade'`.
  - Rejects (`null`) when `msg.s` is a string that does not match `expectedSymbol` case-insensitively.
  - Returns `normalizePositivePrice(msg.p)`.
- `parseHttpLastTradePrice`:
  - Non-empty array (`/api/v3/trades` returns oldest-first): reads `data[data.length - 1]?.price`.
  - Object (e.g. `/api/v3/ticker/price`): reads `data.price`.
  - Anything else: returns `null`.

### `backpackAdapter` (lines 62-111)

- `buildSubscribeFrames`: ignores `feed` and always returns one JSON frame subscribing to `['trade.' + symbol, 'ticker.' + symbol]` with `id: 1`, preserving `symbol` casing (e.g. `SOL_USDC`).
- `parseWsTradePrice`:
  - Calls `JSON.parse(rawData)` and unwraps `parsed.data` when it is a non-null object.
  - Rejects if `msg` is falsy or if `msg.s` is a string that does not match `expectedSymbol` case-insensitively.
  - `msg.e === 'trade'`: returns `normalizePositivePrice(msg.p)`.
  - `msg.e === 'ticker'`: returns `normalizePositivePrice(msg.c)` (latest spot trade close price on a 1s cadence).
  - Any other event: returns `null`.
- `parseHttpLastTradePrice`:
  - Non-empty array (`/api/v1/trades` returns newest-first): reads `data[0]?.price`.
  - Object (e.g. `/api/v1/ticker`): reads `data.lastPrice` (not `price`).
  - Anything else: returns `null`.

### `EXCHANGE_SPOT_ADAPTERS` (lines 113-116)

| Exchange ID | Adapter |
| --- | --- |
| `binance` | `binanceAdapter` |
| `backpack` | `backpackAdapter` |

Typed as `Record<ExchangeId, ExchangeSpotAdapter>` using `ExchangeId` from `packages/commons/exchangeRegistry.ts` (`SUPPORTED_EXCHANGES = ['binance', 'backpack'] as const`), so TypeScript requires an adapter whenever a new supported exchange is added.

### Binance vs. Backpack Quick Comparison

| Behavior | Binance | Backpack |
| --- | --- | --- |
| WS subscribe frame | Skipped if stream is already in URL; else lowercased `<symbol>@trade` | Always sent: `trade.<symbol>` and `ticker.<symbol>` (original casing) |
| WS events accepted | `trade`, `aggTrade` (field `p`) | `trade` (field `p`), `ticker` (field `c`) |
| HTTP trades array order | Oldest-first (reads `data[data.length - 1].price`) | Newest-first (reads `data[0].price`) |
| HTTP ticker object field | `data.price` | `data.lastPrice` |

---

## 4. Spot Price Index Calculation (`apps/ws/src/priceIndex.ts`)

Pure decimal math module that combines exchange observations into one weighted spot Price Index.

### Constants & Types

- `PriceDecimal` (lines 4-5): `Decimal.clone({ precision: 40 })` — uses 40 significant decimal digits instead of IEEE-754 floats.
- `STALE_FEED_THRESHOLD_MS` (line 7): `60_000` ms (60 seconds).
- `MIN_DEVIATION_FACTOR` / `MAX_DEVIATION_FACTOR` (lines 8-9): `0.97` (-3%) and `1.03` (+3%).
- `FeedObservation` (lines 11-17): `{ exchange, weight, lastTradePrice, lastUpdatedAt, wsConnected }`.
- `PriceIndexResult` (lines 19-29): discriminated union on `ok`.
  - `{ ok: true, indexPrice: string, activeFeeds: ExchangeId[] }`
  - `{ ok: false, indexPrice: null, activeFeeds: [] }`

### Helpers

- `isPositiveDecimalString(value)` (lines 31-37): TypeScript type guard that requires:
  1. `typeof value === 'string'`.
  2. `value.trim()` matches `/^\d+(\.\d+)?$/` (rejects signs, scientific notation, commas, empty strings, leading/trailing dots).
  3. `new PriceDecimal(value.trim()).gt(0)` (rejects `'0'`, `'0.0'`, etc.).
- `computeMedian(values)` (lines 39-49): throws if `values` is empty; copies the array with `[...values]`; sorts ascending with `a.comparedTo(b)`; returns the middle element for odd length or the mean of the two middle elements for even length.

### `calculatePriceIndex(observations, now = Date.now())` (lines 55-99)

1. **Filter active feeds:** keeps observations where all five conditions hold:
   - `obs.wsConnected === true`
   - `obs.weight > 0`
   - `isPositiveDecimalString(obs.lastTradePrice)`
   - `obs.lastUpdatedAt !== null`
   - `now - obs.lastUpdatedAt <= STALE_FEED_THRESHOLD_MS` (inclusive boundary: `60,000` ms is active, `60,001` ms is stale)
2. **Handle total outage:** if `active.length === 0`, returns `{ ok: false, indexPrice: null, activeFeeds: [] }`. `marketRunner.ts` publishes `isOracleHealthy: false` with `indexPrice: ''`, and `apps/engine/src/application/commands/marketUpdate.ts` (lines 26-32) marks `existing.isOracleHealthy = false` in the engine.
3. **Parse prices:** converts each active `lastTradePrice.trim()` to `PriceDecimal` (`rawPrices`).
4. **Compute median and bounds:** calculates the unweighted `median` of `rawPrices`, then sets `lowerBound = median * 0.97` and `upperBound = median * 1.03`.
5. **Sum active weights:** adds `obs.weight` across only `active` feeds into `totalActiveWeight`.
6. **Clamp and renormalize:** for each active feed, clamps its price into `[lowerBound, upperBound]` via `PriceDecimal.min(upperBound, PriceDecimal.max(lowerBound, rawPrices[i]!))`, computes `weightPct = obs.weight / totalActiveWeight` (so remaining active weights always sum to `1`), and accumulates `weightPct * clampedPrice` into `weightedSum`.
7. **Return result:** `{ ok: true, indexPrice: weightedSum.toFixed(), activeFeeds: active.map((obs) => obs.exchange) }`.

### Edge Cases

- **Two active feeds:** `computeMedian` returns the midpoint of the two prices. If the prices differ by more than `1.03 / 0.97 - 1` (~6.19%), both prices hit the ±3% bounds and clamp inward toward the midpoint (for example, `100` and `120` give median `110`, clamping to `106.7` and `113.3`).
- **Future timestamps:** `now - obs.lastUpdatedAt <= STALE_FEED_THRESHOLD_MS` does not reject negative differences. In normal runtime, `lastUpdatedAt` comes from `Date.now()` in the same process.

---

## Remaining `apps/ws` Topics to Cover

- `marketRunner.ts` feed lifecycle: `fetchLatestHttpTrade`, `connectFeed`, `scheduleFeedRetry`, `stopMarket`, `stopAll`.
- Timers and guards inside `startMarket`: `tickTimer` (1s publish loop and `publishing` re-entrancy flag) and `healthTimer` (10s retry and 30s HTTP refresh threshold).
- `syncMarketsList` reconciliation and edge cases.
- `apps/ws/tests/price-index.test.ts` coverage.
