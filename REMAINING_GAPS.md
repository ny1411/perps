# Remaining Gaps

Concise list of remaining gaps across backend, engine, WebSocket, persistence, frontend follow-ups, tests, and tooling.

## 1. Orders, Fills & Account Queries

- **Open orders query & real-time sync:** `GET /orders/open/:marketId` and `GET /orders/:marketId` are stubbed; engine exposes no `get_open_orders` command and omits open orders from `user_snapshot`, so frontend tracks GTC orders per session only.
  - Files to change: [packages/commons/index.ts](packages/commons/index.ts#L60-L162), [apps/engine/src/application/processEngineMessage.ts](apps/engine/src/application/processEngineMessage.ts#L17-L41), [apps/engine/src/application/processClientWebSocketBalanceMessage.ts](apps/engine/src/application/processClientWebSocketBalanceMessage.ts#L12-L17), [apps/backend/src/routes/order.ts](apps/backend/src/routes/order.ts#L215-L219), [apps/frontend/src/components/TradingTerminal.tsx](apps/frontend/src/components/TradingTerminal.tsx#L411-L434).
- **Rich `POST /orders` execution payload:** `POST /orders` omits `result.status`, `result.filledQty`, `result.fills`, and `balanceUpdates`, returning `"Order did not complete"` for both resting GTC and 0-fill IOC orders.
  - Files to change: [apps/backend/src/routes/order.ts](apps/backend/src/routes/order.ts#L104-L134), [apps/frontend/src/services/api.ts](apps/frontend/src/services/api.ts#L455-L493), [apps/frontend/src/components/OrderForm.tsx](apps/frontend/src/components/OrderForm.tsx#L194-L246).
- **Trade / fill history & closed positions:** `GET /fills`, `GET /equity/available`, and `GET /positions/closed/:marketId` are commented stubs; engine `fillsByMarket` is not queryable over Redis RPC.
  - Files to change: [packages/commons/index.ts](packages/commons/index.ts#L60-L162), [apps/engine/src/domain/orderbook.ts](apps/engine/src/domain/orderbook.ts#L44), [apps/engine/src/application/processEngineMessage.ts](apps/engine/src/application/processEngineMessage.ts#L17-L41), [apps/backend/src/app.ts](apps/backend/src/app.ts#L214-L219), [apps/backend/src/routes/positions.ts](apps/backend/src/routes/positions.ts#L74-L77), [apps/frontend/src/components/PositionsTable.tsx](apps/frontend/src/components/PositionsTable.tsx#L483-L526).
- **`GET /dashboard` & `/auth/me` account payload:** `GET /dashboard` returns only `{ markets }` (no `balance`, `availableMargin`, or `unrealizedPnl`), and `POST /auth/signup` stores plaintext passwords.
  - Files to change: [apps/backend/src/app.ts](apps/backend/src/app.ts#L40-L89), [apps/backend/src/routes/auth.ts](apps/backend/src/routes/auth.ts#L34-L89).
- **TP / SL orders:** Not implemented in `ToEngine`, `createOrder`, or `OrderForm`.
  - Files to change: [packages/commons/index.ts](packages/commons/index.ts#L39-L58), [apps/backend/src/routes/order.ts](apps/backend/src/routes/order.ts#L29-L83), [apps/engine/src/application/commands/createOrder.ts](apps/engine/src/application/commands/createOrder.ts#L90-L351), [apps/frontend/src/components/OrderForm.tsx](apps/frontend/src/components/OrderForm.tsx#L285-L561).

## 2. Fees, Risk & Engine Telemetry

- **Fee tier & fee vault exposure:** `getFeeScheduleResponse`, `getUserFeeProfile`, and `getFeeVaultSnapshot` exist only in engine; frontend `OrderForm` estimates using Tier 1 rates (`0.02%` / `0.05%`).
  - Files to change: [packages/commons/index.ts](packages/commons/index.ts#L60-L162), [apps/engine/src/domain/fees.ts](apps/engine/src/domain/fees.ts#L184-L436), [apps/engine/src/application/processEngineMessage.ts](apps/engine/src/application/processEngineMessage.ts#L17-L41), [apps/backend/src/routes/risk.ts](apps/backend/src/routes/risk.ts#L1-L61), [apps/frontend/src/components/OrderForm.tsx](apps/frontend/src/components/OrderForm.tsx#L42-L43).
- **Authoritative `liquidationPrice` on `EnginePosition`:** `toEnginePosition` omits `liquidationPrice` and `bankruptcyPrice` (frontend computes them client-side via `computeHyperliquidRisk`).
  - Files to change: [packages/commons/index.ts](packages/commons/index.ts#L106-L119), [apps/engine/src/domain/positions.ts](apps/engine/src/domain/positions.ts#L14-L51), [apps/engine/src/domain/risk/liquidation.ts](apps/engine/src/domain/risk/liquidation.ts#L103-L161).
- **Real-time liquidation, ADL, funding & order events over WS:** `client-ws` only routes `orderbook_snapshot`, `trade`, and `user_snapshot`; no `ticker.all` multi-market summary or live risk/order push channels exist.
  - Files to change: [apps/engine/src/infrastructure/redis/clientWebSocketsPublisher.ts](apps/engine/src/infrastructure/redis/clientWebSocketsPublisher.ts#L6-L41), [apps/engine/src/application/commands/marketUpdate.ts](apps/engine/src/application/commands/marketUpdate.ts#L61-L102), [apps/client-ws/index.ts](apps/client-ws/index.ts#L22-L138), [apps/frontend/src/services/websocket.ts](apps/frontend/src/services/websocket.ts#L227-L320).

## 3. Market Data, Charts & Admin Control

- **Historical OHLCV candles & 24h market stats:** No candle aggregation or 24h high/low/volume/OI endpoint exists; `Chart` builds session-only candles from live WS ticks.
  - Files to change: [apps/ws/src/marketRunner.ts](apps/ws/src/marketRunner.ts#L218-L245), [apps/engine/src/application/processClientWebSocketMarketMessage.ts](apps/engine/src/application/processClientWebSocketMarketMessage.ts#L12-L25), [apps/backend/src/services/marketData.service.ts](apps/backend/src/services/marketData.service.ts#L1-L6), [apps/frontend/src/components/Chart.tsx](apps/frontend/src/components/Chart.tsx#L58-L130).
- **Admin market list, edit, and delete routes:** Only create, retry, and launch exist; broken feeds on any single market freeze matching globally across all markets.
  - Files to change: [apps/backend/src/routes/admin.ts](apps/backend/src/routes/admin.ts#L31-L329), [apps/engine/src/domain/pricing/markPrice.ts](apps/engine/src/domain/pricing/markPrice.ts#L225-L251), [apps/frontend/src/components/AdminConsole.tsx](apps/frontend/src/components/AdminConsole.tsx#L80-L185).

## 4. Persistence & Cold-Start Recovery

- **Postgres persistence beyond `User` and `Market`/`MarketFeed`:** Orders, fills, positions, 30d volumes, `feeVault`, `insuranceFund`, and `liquidationHistory` are held in engine memory and persisted in the Redis commit journal plus JSON snapshots; dedicated Postgres projections remain unimplemented.
  - Files to change: [packages/db/prisma/schema.prisma](packages/db/prisma/schema.prisma#L16-L52), [apps/engine/src/domain/orderbook.ts](apps/engine/src/domain/orderbook.ts#L41-L48), [apps/engine/src/infrastructure/snapshot/snapshot.ts](apps/engine/src/infrastructure/snapshot/snapshot.ts#L90-L262).
- **Disaster recovery and database bootstrap:** Normal process restarts now restore snapshot state and committed outcomes, and a missing/mismatched `SNAPSHOT_VERSION` stops startup. Recovery after loss of both snapshots and retained Redis history, automated reconciliation, and complete Postgres-based bootstrap remain deferred.
  - Files to change: [apps/engine/index.ts](apps/engine/index.ts#L13-L25), [apps/engine/src/infrastructure/snapshot/snapshot.ts](apps/engine/src/infrastructure/snapshot/snapshot.ts#L146-L262).

## 5. Tooling, Tests, Cleanup & Docs

- **Outdated backend test suites (`8 pass, 39 fail`):** Tests hit old paths (`/signup`, `/signin`, `/order`), `Authorization: Bearer` headers, `../loopback` mocks, and pre-`feeds` `/admin/market` payloads.
  - Files to change: [apps/backend/tests/backend.test.ts](apps/backend/tests/backend.test.ts#L91-L760), [apps/backend/tests/integration.test.ts](apps/backend/tests/integration.test.ts#L47-L320), [apps/backend/tests/setup.test.ts](apps/backend/tests/setup.test.ts#L4-L76).
- **Broken backend `tsconfig` & missing Turborepo `check-types` scripts:** `tsc --noEmit` fails on `bun-types`; only `frontend` and `@repo/ui` expose `check-types`.
  - Files to change: [apps/backend/tsconfig.json](apps/backend/tsconfig.json#L29-L31), [apps/backend/package.json](apps/backend/package.json#L25-L30), [apps/engine/package.json](apps/engine/package.json#L12-L14), [apps/client-ws/package.json](apps/client-ws/package.json#L12-L14), [apps/ws/package.json](apps/ws/package.json#L6-L9), [packages/commons/package.json](packages/commons/package.json#L1-L15), [packages/db/package.json](packages/db/package.json#L16-L18).
- **Unused legacy frontend static files & stale markdown docs:** Legacy static landing files remain in `apps/frontend`, and workspace docs lag behind current engine/WS code.
  - Files to change: [apps/frontend/main.js](apps/frontend/main.js), [apps/frontend/styles.css](apps/frontend/styles.css), [apps/frontend/static/index.html](apps/frontend/static/index.html), [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md), [apps/engine/README.md](apps/engine/README.md), [apps/client-ws/README.md](apps/client-ws/README.md), [apps/frontend/README.md](apps/frontend/README.md), [docs/FEES_AND_INSURANCE.md](docs/FEES_AND_INSURANCE.md).
