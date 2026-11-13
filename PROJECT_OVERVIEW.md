# Project overview

## What this repository contains

This is a Bun and TypeScript workspace for a small perpetuals trading prototype. The runtime services are:

- `apps/backend`: Express HTTP API for signup/signin, balance funding, market administration, and order submission/cancellation.
- `apps/engine`: Redis-stream consumer that maintains in-memory balances and orderbooks, checks margin, and matches orders.
- `apps/ws`: external market-data collector. It reads market feed configuration from PostgreSQL, subscribes to depth updates, estimates a mark price, and publishes it to the engine stream.
- `apps/client-ws`: WebSocket server for clients. It reads orderbook snapshots from Redis and broadcasts them to connected sockets.
- `apps/frontend`: Single-viewport full-bleed video-background landing page and React + Tailwind perpetuals exchange trading terminal (referencing Backpack Exchange and Hyperliquid) consuming backend APIs and client-ws WebSockets.

Shared packages include `packages/commons` (TypeScript message and reply types), `packages/db` (Prisma client, PostgreSQL schema, and migrations), and small starter UI/config packages.

## Service and data flow

```mermaid
flowchart TB
    FE["Frontend / Client<br/>(apps/frontend · Port 5173)"]

    BE["Backend<br/>Express · Port 3000"]
    DB[("PostgreSQL<br/>Users · Markets<br/>Prisma")]

    R_ENGINE[("Redis Stream<br/>engine")]
    R_BACKEND[("Redis Stream<br/>to-backend")]
    R_MARKET[("Redis Stream<br/>market_update")]
    R_CLIENT[("Redis Stream<br/>client-ws")]

    ENG["Engine<br/>In-memory Balances<br/>Orderbooks"]

    MD["Market-data Service<br/>apps/ws"]
    CWS["Client WebSocket Service<br/>apps/client-ws<br/>Port 8080"]

    FE -->|"HTTP + JWT Token Header"| BE
    BE <-->|"Prisma ORM"| DB

    BE -->|"Commands + loopbackId"| R_ENGINE
    R_ENGINE -->|"Engine commands"| ENG

    ENG -->|"Replies + loopbackId"| R_BACKEND
    R_BACKEND --> BE

    MD -->|"market_update"| R_MARKET
    R_MARKET --> ENG

    ENG -->|"orderbook_snapshot"| R_CLIENT
    R_CLIENT --> CWS

    FEED["External Market Feed"]
    FEED -->|"WebSocket Depth<br/>+ HTTPS Snapshot"| MD

    CWS <-->|"WebSocket Broadcast"| FE

    classDef frontend fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef backend fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef engine fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef redis fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
    classDef service fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    classDef database fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e

    class FE,FEED frontend
    class BE backend
    class DB database
    class ENG engine
    class MD,CWS service
    class R_ENGINE,R_BACKEND,R_MARKET,R_CLIENT redis
```

The arrows indicate the implemented paths. Redis Streams are the inter-service transport; PostgreSQL is accessed by the backend and market-data service, while the engine's active book and balance state is currently held in process memory.

### HTTP API to backend

`apps/backend/src/app.ts` constructs the Express app, parses JSON, rejects non-object mutation bodies, and mounts `/auth`, `/orders`, `/admin`, and `/positions`. The standalone entry point listens on port 3000. Authenticated routes expect the JWT in a `token` header (not a Bearer authorization header). The JWT payload contains `userId` and is verified with `PUBLIC_JWT_SECRET`.

- `POST /auth/signup`: validates basic string fields and an eight-character minimum password, then inserts a user through Prisma.
- `POST /auth/signin`: looks up username, compares the submitted password with the stored value, and returns a one-hour JWT.
- `POST /onramp`: authenticated; reads the user's persisted balance, adds the positive decimal-string amount, asks the engine to set its balance through Redis, then stores the new total in PostgreSQL after engine acceptance.
- `POST /orders`: authenticated; validates market/order fields, creates an order ID, sends `create_order` through Redis and waits for the engine reply. It returns the engine's order ID and initial margin when accepted.
- `DELETE /orders`: authenticated; validates the user, market and order ID, sends `cancel_order`, and returns the engine's acceptance/rejection.
- `POST /admin/market`: admin-token protected; validates slug, image URL and exchange WebSocket/HTTPS depth URLs, stores the market, and asks the engine to initialize an in-memory book. The HTTP URL must have a `symbol` query parameter.
- `POST /admin/market/:marketId/retry`: retries engine market initialization for a stored market.
- `POST /admin/markets/launch`: initializes a market in the engine and sends each persisted user's balance to the engine before reporting that the book is open.
- `/positions` is mounted, but has no active endpoints.

`requireJsonObjectBody` applies to POST/PUT/PATCH/DELETE. Malformed JSON gets a 400 response. Input and balances are represented as decimal strings; the backend uses Decimal.js helpers to avoid binary floating-point arithmetic for balance validation and addition.

### Backend ↔ engine command/reply loop

The backend writes commands to the Redis Stream named `engine`. A command is one of `create_market`, `onramp`, `create_order`, `cancel_order`, or `market_update`, as defined in `packages/commons/index.ts`. For request/reply operations, the backend generates a `loopbackId`, stores the pending Promise resolver in a process-local map, then writes the ID with the command. Its consumer group reads the `to-backend` stream, parses any JSON-encoded `result`, resolves the matching Promise for accepted/rejected replies, and acknowledges the stream entry. The caller waits up to 10 seconds; a timeout rejects the request and attempts to delete the command entry.

The engine reads `engine` using consumer group `engine`, dispatches commands in `processEngineMessage`, and publishes command replies to `to-backend`. Most replies copy the `loopbackId`, allowing the backend to correlate the response. The market-data `market_update` is an asynchronous event, not a backend request: its producer currently supplies an empty loopback ID and the engine only updates its in-memory mark price.

Redis consumer groups/streams must exist or be created as part of runtime setup. The backend code creates its `to-backend` group; the engine code has group creation examples commented out, so deployment setup must create the `engine` and `client-ws` groups before those consumers can read reliably.

### Engine behavior

`apps/engine/index.ts` runs two loops: the command consumer and the client snapshot publisher. `orderbooks` and `balances` are process-local collections in `src/domain/orderbook.ts`; restarting the engine clears them, so the current implementation relies on market launch and balance initialization to repopulate state.

- Market initialization creates an empty book with bid/ask maps, `lastTradedPrice = -1`, and no mark price. It does not persist the book.
- Onramp sets an engine-side user balance. For an existing balance, the message is the new total balance and the handler recalculates available funds as total minus locked funds; for a new balance it sets available funds and zero locked funds.
- Limit orders reserve `price × quantity ÷ leverage` from available balance, then match against crossing opposite-side levels. Unfilled quantity rests on the requested price. Matching uses best-price ordering and FIFO order within a price level; fills update quantities and last traded price.
- Market orders match available opposite-side liquidity subject to a 2.5% bound around the current book midpoint, reserve margin for fills, and return fill details. The implementation also adds any remaining quantity to the same-side book, using the remaining available balance as its price key; this is the current code behavior.
- Cancellation searches both sides for the matching user's order, removes it, and releases margin proportional to its unfilled quantity.
- Mark-price commands update `markPrice` only when the engine already has the named market.

Engine replies can include status/message, order ID, initial margin, and matching result (fills, filled quantity, remaining quantity). Although fills are returned in the immediate engine reply, the backend does not persist orders or fills in the current order submission path.

### External prices: `apps/ws` → engine

The market-data service reads market IDs, symbols (from the `symbol` query parameter in `httpsURL`), and feed URLs from the `Market` table. It periodically checks for new markets every 10 seconds. For each market it opens the configured external WebSocket, subscribes to `depth.200ms.<symbol>`, and fetches the HTTPS depth snapshot on connection. It merges incoming bid/ask levels into local maps and derives a mark price as the midpoint of best bid and best ask when both exist and the book is not crossed. It publishes a `market_update` event to the `engine` Redis stream. Closed feeds reconnect after about one second.

The engine stores this value as `markPrice`; it does not currently use it for order matching, liquidation, or risk enforcement. The feed collector's local depth maps are separate from the engine's own orderbook, which is formed by the prototype's submitted orders.

### Orderbook updates: engine → `apps/client-ws` → clients

The engine's snapshot loop serializes each in-memory market book to `{ marketId, bids, asks, markPrice, lastTradedPrice }` and appends it to the Redis Stream `client-ws`, with `type: "orderbook_snapshot"` and JSON in `data`. `apps/client-ws` listens on port 8080, reads that stream with consumer group `client-ws`, sends the `data` string to open WebSocket connections, and acknowledges entries after sending.

Clients may send JSON `SUBSCRIBE` and `UNSUBSCRIBE` messages with parameter strings such as `depth.SOL_USDC` or `trade.SOL_USDC`. The server tracks sockets under those keys and removes them when they unsubscribe or disconnect. In the current broadcast loop, however, each snapshot is sent to every socket in every subscription bucket; it does not use the subscription key to select a market or channel. A newly connected client also receives a plain-text welcome message.

## Persistence and shared data

`packages/db/prisma/schema.prisma` defines PostgreSQL models for `User`, `Market`, `Order`, and `Fill`. The implemented HTTP flows actively persist users and market configuration. User balance is persisted on successful onramp. The current engine order creation/cancel/matching code maintains orders and fills only in memory and replies; it does not write the `Order` or `Fill` tables. The database schema includes those models, but their presence does not mean the persistence workflow is implemented.

`packages/commons` contains shared stream command and reply types. `packages/ui` contains basic reusable React `Button`, `Card`, and `Code` components but is not currently connected to an app. ESLint and TypeScript config packages support the workspace. The root scripts invoke Turbo for build, dev, lint, and type checking.

## Incomplete or currently limited areas

- There is no frontend application in this repository, only backend HTTP and client WebSocket interfaces.
- The positions router has no endpoints. Backend liquidation and market-data service modules are placeholders; liquidation/risk checks are not wired into the feed path.
- Engine books and balances are in memory, not restored from order/fill records on engine restart. Admin launch repopulates markets and user balances, but not open orders.
- Order and fill database models are not used in current engine order flows; account position, realized/unrealized PnL, funding, and liquidation workflows are not implemented.
- The external feed updates the engine mark price, while client snapshots are published from the engine's own orderbook. These are distinct data sets.
- Client WebSocket subscription tracking exists, but outgoing snapshots are broadcast to all connected subscribed sockets rather than filtered by subscription.
- The workspace contains backend and engine tests; this overview does not claim those tests were run as part of documenting the code.

## Configuration and local entry points

Runtime code expects environment configuration including `DATABASE_URL`, `PUBLIC_JWT_SECRET`, and `ADMIN_SECRET`; Redis clients use their library defaults unless environment or runtime configuration changes them. The backend starts with `bun run src/index.ts` in `apps/backend`. The market-data and client WebSocket packages define `dev` scripts, and their entry points are `apps/ws/index.ts` and `apps/client-ws/index.ts`. The engine entry point is `apps/engine/index.ts` (its package currently has no `dev` script declared). The root package expects Bun and Turbo for workspace tasks.
