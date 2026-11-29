# Client WebSocket Server (`apps/client-ws`)

WebSocket fan-out server (`:8080`) that consumes engine snapshots/events from Redis Stream `client-ws` and routes them to subscribed clients.

## Stack & Env

- **Stack:** Bun, `ws` (`WebSocketServer`), `redis`, `jsonwebtoken`.
- **Env:** `PUBLIC_JWT_SECRET` (required for `AUTH` verification).

## Run

```bash
bun install
bun run index.ts
```

## Protocol (`index.ts`)

- **On connect:** sends `{ "type": "connected" }`.
- **Client → Server:**
  - `AUTH`: `{ "method": "AUTH", "token": "<jwt>", "id"?: number }` → verifies JWT `userId` and responds `{ "type": "authenticated" }`.
  - `SUBSCRIBE` / `UNSUBSCRIBE`: `{ "method": "SUBSCRIBE", "params": ["depth.<symbol>", "trade.<symbol>", "balance"], "id"?: number }`. Topic `balance` requires prior `AUTH`.
- **Redis Stream `client-ws` → Subscribers (consumer group `client-ws`):**
  - `orderbook_snapshot` → broadcast to `depth.<payload.symbol>`.
  - `trade` → broadcast to `trade.<payload.symbol>` (ready on `client-ws`; not yet emitted by `apps/engine`).
  - `user_snapshot` → sent only to `balance` subscribers whose authenticated `userId` matches `payload.userId`.
