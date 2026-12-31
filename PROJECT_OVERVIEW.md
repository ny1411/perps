# Project Overview

Compact architectural reference for the `perps` monorepo matching the current codebase.

## Architecture & Data Flow

```mermaid
flowchart TB
    FE["apps/frontend<br/>React 19 · Vite :5173"]
    BE["apps/backend<br/>Express 5 :3000"]
    DB[("PostgreSQL<br/>User · Market<br/>Prisma 7 + pg")]

    R_ENG[("Redis Stream<br/>engine")]
    R_BE[("Redis Stream<br/>to-backend")]
    R_CWS[("Redis Stream<br/>client-ws")]

    ENG["apps/engine<br/>In-memory Orderbooks & Balances<br/>Snapshots + Stream Replay"]
    MD["apps/ws<br/>External Depth Indexer"]
    CWS["apps/client-ws<br/>ws Server :8080"]
    FEED["External Exchange<br/>WS Depth + HTTPS Snapshot"]

    FE -->|"HTTP + token header"| BE
    BE <-->|"Prisma ORM"| DB
    BE -->|"Commands + loopbackId"| R_ENG
    R_ENG -->|"xReadGroup (engine)"| ENG
    ENG -->|"Replies + loopbackId"| R_BE
    R_BE -->|"xReadGroup (backend-*)"| BE

    FEED -->|"depth.200ms.<symbol> + ?symbol="| MD
    MD -->|"Reads Market configs"| DB
    MD -->|"market_update (loopbackId: '')"| R_ENG

    ENG -->|"orderbook_snapshot · user_snapshot"| R_CWS
    R_CWS -->|"xReadGroup (client-ws)"| CWS
    CWS <-->|"WS: AUTH · SUBSCRIBE · UNSUBSCRIBE"| FE
```

## Runtime Services

### 1. `apps/backend` (Express 5, `:3000`)
- Mounts `/auth`, `/orders`, `/admin`, `/positions`, plus `/dashboard` and `/onramp` in `src/app.ts`.
- Enforces JSON object bodies (`requireJsonObjectBody`) on mutations and authenticates users via JWT in `req.headers.token` (`PUBLIC_JWT_SECRET`, payload `{ userId }`).
- Correlates Redis RPC calls (`sendToEngineQueue` → `engine` stream → `to-backend` stream) using `loopbackId` with a 10s timeout; serializes concurrent `/onramp` requests per user via `runForUser`.
- Decimal arithmetic uses `decimal.js` (`src/utils/money.ts`).

| Route | Auth | Behavior |
| --- | --- | --- |
| `POST /auth/signup`, `POST /auth/signin` | Public | Creates user (`password.length >= 8`, plaintext stored) / issues 1h JWT. |
| `GET /dashboard` | JWT (`token`) | Returns `{ markets }` (`id`, `slug`, `symbol`, `imageUrl`) from Postgres. |
| `POST /onramp` | JWT (`token`) | Adds positive `amount` to Postgres `User.balance`, sends new total via `onramp` to engine, persists on `accepted`. |
| `POST /orders` | JWT (`token`) | Validates `limit`/`market` (`gtc`/`ioc`/`fok` for limit, `ioc`/`fok` for market), `leverage >= 1`, dispatches `create_order`. |
| `GET /orders/open`, `GET /orders/open/:marketId` | JWT (`token`) | Queries engine `get_open_orders` for the authenticated user's resting orders across all markets or one market. |
| `DELETE /orders` | JWT (`token`) | Validates `orderId` (`order-*`) and user existence, dispatches `cancel_order`. |
| `POST /admin/market`, `POST /admin/market/:marketId/retry` | Admin JWT (`token`) + `ADMIN_SECRET` (`x-admin-key`) | Stores `Market` (`slug`, `symbol`, `imageUrl`, `wssURL`, `httpsURL`), dispatches `create_market` (retry re-dispatches). |
| `POST /admin/markets/launch` | Admin JWT (`token`) + `ADMIN_SECRET` (`x-admin-key`) | Re-initializes market and sends all Postgres `User.balance` totals to engine via `onramp`. |

### 2. `apps/engine` (Bun worker)
- **Startup:** Restores latest `snapshot-*.json` matching `SNAPSHOT_VERSION` (`src/infrastructure/snapshot/snapshot.ts`), replays unacknowledged/newer `engine` stream entries (`replayFromLastProcessedId`), ensures Redis consumer groups (`engine`, `client-ws`), schedules snapshots every 10 minutes, and runs `readFromEngineQueue()`, `sendMarketDataToClientWebSocket()` (1s), and `sendBalanceDataToClientWebSocket()` (1s).
- **Commands (`processEngineMessage`):**
  - `create_market`: Initializes empty `Orderbook` (`bids`, `asks`, `lastTradedPrice: -1`, `markPrice: null`).
  - `onramp`: Sets `balances.get(userId)` (`available = amount - locked` for existing users, or `{ available: amount, locked: '0' }`).
  - `market_update`: Updates `orderbook.markPrice` on matching `marketId`.
  - `create_order`:
    - Applies 11-tier 30-day rolling notional volume maker/taker fee rates (`$0` Tier 1 `0.020%/0.050%` down to `>= $250M` VIP 5 `0%/0.015%`), tracks per-user 30d fill volume, and credits deducted fees into `feeVault` (persisted in snapshots).
    - `limit`: Pre-locks `price * qty / leverage` + fee reserve from `available` to `locked`, runs `matchLimitOrder` (best-price + FIFO), unlocks unfilled `ioc` margin/fee reserve, rests unfilled `gtc` orders.
    - `market`: Validates `available > 0`, runs `matchMarketOrder` within a `±2.5%` bound around mark/index price (clamped by `available` covering margin + tier taker fee), locks `price * fillQty / leverage` per fill.
  - `cancel_order`: Removes user's resting order from `bids`/`asks` and releases proportional margin and fee reserve.
- **Snapshots to `client-ws`:** Publishes `orderbook_snapshot` (`marketId`, `symbol`, `bids`, `asks`, `markPrice`, `lastTradedPrice`) and `user_snapshot` (`userId`, `availableBalance`, `lockedBalance`, `positions`) every 1s.
- **Fee & Insurance Spec:** See [docs/FEES_AND_INSURANCE.md](docs/FEES_AND_INSURANCE.md) (`0%` funding rate fee, `1.0%` planned liquidation fee; open orders, fills, 30d volumes, and `feeVault` are persisted in engine snapshots).

### 3. `apps/ws` (External Market-Data Indexer)
- Polls Postgres `Market` every 10s (`syncMarkets`).
- Parses `symbol` from the `httpsURL` query string (`?symbol=...`), subscribes to `depth.200ms.<symbol>` on `wssURL`, hydrates from `httpsURL` depth snapshot, merges incremental bids/asks, computes `(bestBid + bestAsk) / 2` when non-crossed, and appends `market_update` (`loopbackId: ''`) directly to Redis stream `engine`. Reconnects after 1s on close.

### 4. `apps/client-ws` (`ws`, `:8080`)
- Reads `client-ws` stream (`client-ws` consumer group) and sends `{ type: 'connected' }` on connect.
- Client commands: `AUTH` (`token` verified via `PUBLIC_JWT_SECRET`), `SUBSCRIBE` / `UNSUBSCRIBE` for `depth.<symbol>`, `trade.<symbol>`, or authenticated `balance`.
- Routes `orderbook_snapshot` → `depth.<symbol>`, `trade` → `trade.<symbol>`, and `user_snapshot` → `balance` (filtered to matching `authenticatedUsers` `userId`).

### 5. `apps/frontend` (React 19 + Vite 6 + Tailwind CSS, `:5173`)
- Routes (`react-router-dom`): `/` (landing + `AuthModal`), protected `/dashboard`, `/markets`, `/admin`, `/profile`, `/trade`, `/:marketSlug`.
- Proxies `/auth`, `/orders`, `/onramp`, `/admin`, `/positions` to `http://localhost:3000` (`vite.config.ts`).

### 6. `apps/bots` (Market-Maker Bot Service)
- Independent Bun worker operating two normal user accounts (`bot-buyer` and `bot-seller`) via backend HTTP routes (`/auth/signup`, `/auth/signin`, `/onramp`, `/markets`, `/account`, `/orders/open`, `/orders`) and `client-ws` (`depth.<symbol>`, `trade.<symbol>`, `balance`).
- Seeds balances at `100,000` (`>= 50,000` refill threshold), maintains `7` open bids and `7` open asks per healthy market around `markPrice`, rotates across `symmetric`, `positive`, and `negative` skew states, and executes capped `ioc` taker trades within the `±2.5%` market price band.

### 7. Shared Packages
- `packages/commons`: `ToEngine`, `CreateOrderCommand`, `Result`, `EngineReply` types.
- `packages/db`: Prisma 7 (`@prisma/adapter-pg` + `pg`) client (`prisma`) and `getPrismaErrorDetails`; schema models: `User` (`id`, `username`, `email`, `password`, `balance`) and `Market` (`id`, `slug`, `symbol`, `imageUrl`, `wssURL`, `httpsURL`).

