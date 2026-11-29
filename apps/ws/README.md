# Market Data Indexer (`apps/ws`)

External exchange depth collector that derives `markPrice` from live orderbooks and publishes `market_update` events to `apps/engine`.

## Stack & Env

- **Stack:** Bun, built-in `WebSocket`, `fetch`, `db` (Prisma), `commons`, `redis`.
- **Env:** `DATABASE_URL` (via `db`).

## Run

```bash
bun install
bun run dev    # bun --watch index.ts
bun run start  # bun index.ts
```

## Behavior (`index.ts`)

1. Polls PostgreSQL `Market` rows (`id`, `slug`, `symbol`, `wssURL`, `httpsURL`) every `10s` (`syncMarkets`) and starts a feed client per unstarted market.
2. **Parses `symbol` from `httpsURL` query string** (`new URL(market.httpsURL).search` → `?symbol=...`) for upstream subscriptions.
3. Opens `wssURL`, subscribes to `depth.200ms.<symbol>`, and fetches the initial depth snapshot from `httpsURL`.
4. Merges bid/ask price levels into local `bidBook`/`askBook` maps, calculates `markPrice = (bestBid + bestAsk) / 2` when both exist and `bestAsk >= bestBid`, and pushes `{ messageType: 'market_update', marketId, markPrice, loopbackId: '', updatedAt }` to Redis Stream `engine`.
5. Automatically reconnects `1s` after socket close.
