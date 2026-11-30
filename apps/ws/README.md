# Market Data Indexer (`apps/ws`)

External multi-exchange spot collector that computes the weighted spot **Price Index** and publishes `1s` `market_update` ticks to `apps/engine`.

## Stack & Env

- **Stack:** Bun, built-in `WebSocket`, `fetch`, `decimal.js`, `db` (Prisma), `commons`, `redis`.
- **Env:** `DATABASE_URL` (via `db`).

## Run

```bash
bun install
bun run dev    # bun --watch index.ts
bun run start  # bun index.ts
```

## Behavior

1. Polls PostgreSQL `Market` + `MarketFeed` rows every `10s` (`syncMarkets`) and manages per-exchange feeds (`binance`, `backpack`) per market.
2. Connects each exchange WebSocket for **last spot trade** updates (`@trade` on Binance; `trade.<symbol>` + `ticker.<symbol>` on Backpack) and fetches initial/quiet-pair fallback prices from `httpsURL`.
3. Retries disconnected or uninitialized feeds every `10s`, and excludes feeds disconnected or stale for `> 60s` (`1 min`) while renormalizing active weights.
4. Clamps any active feed deviating `> ±3%` from the active median before computing the weighted Price Index, and publishes `{ messageType: 'market_update', marketId, indexPrice, isOracleHealthy, activeFeedCount, updatedAt }` to Redis Stream `engine` every `1s`.
