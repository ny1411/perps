# Backend (`apps/backend`)

Express 5 HTTP API gateway running on Bun (`:3000`). Handles auth, collateral onramp, market administration, and order RPCs to `apps/engine`.

## Stack & Env

- **Stack:** Bun, Express 5 (`express`), `db` (Prisma 7 + `pg`), `commons`, `redis` (via `redis` client), `jsonwebtoken`, `decimal.js`.
- **Env:** `DATABASE_URL`, `PUBLIC_JWT_SECRET`, `ADMIN_SECRET`.

## Run

```bash
bun install
bun run dev    # bun run src/index.ts (port 3000)
```

## Architecture & Flow

- `src/app.ts`: Express app (`express.json()`, `requireJsonObjectBody` on `POST`/`PUT`/`PATCH`/`DELETE`), mounts `/auth`, `/orders`, `/admin`, `/positions`, `/risk`, `/operations`.
- `src/middleware/authMiddleware.ts`: verifies JWT in `req.headers.token` (`PUBLIC_JWT_SECRET`) → `req.userId`.
- `src/infrastructure/redis/engineQueue/`: `sendToEngineQueue` registers an operation and enqueues a server-timestamped command together, then waits up to ten seconds for its reply. The stable `backend` consumer group drains pending replies before new replies and acknowledges balance changes only after Postgres projection succeeds. Successful replies clear their waiting timer; a waiting timeout never deletes the command.
- `src/utils/userQueue.ts`: `runForUser(userId, task)` serializes per-user `/onramp` requests.

## Endpoints

| Route | Auth | Description |
| --- | --- | --- |
| `GET /operations/:operationId` | Owner JWT or Admin JWT (`token`) + `ADMIN_SECRET` (`x-admin-key`) | Reads the original operation: pending, or its committed reply and HTTP response. No mutation is retried. |
| `POST /auth/signup` | None | Creates `User` (`username`, `email`, `password.length >= 8`). |
| `POST /auth/signin` | None | Validates credentials and returns 1h JWT (`{ userId }`). |
| `GET /dashboard` | JWT (`token`) | Lists `Market` records (`id`, `slug`, `symbol`, `imageUrl`) from Postgres. |
| `GET /account` | JWT (`token`) | Returns safe profile fields (`id`, `username`, `email`) and an engine account snapshot (`userId`, `availableBalance`, `lockedBalance`, `positions`). Decimal balances remain strings. Returns 503 if the engine times out. |
| `POST /onramp` | JWT (`token`) | Dispatches a deposit delta and initialization balance to the engine. The durable reply consumer projects the committed total to Postgres before resolving the waiter. |
| `POST /orders` | JWT (`token`) | Validates `marketId`, `orderType` (`limit`/`market`), `side` (`buy`/`sell`), `qty > 0`, `leverage >= 1`, `time_in_force` (`gtc`/`ioc`/`fok` for limit; `ioc`/`fok` for market), optional `price`; dispatches `create_order`. |
| `DELETE /orders` | JWT (`token`) | Verifies user exists in Postgres, validates `orderId` (`order-*`), dispatches `cancel_order`. |
| `POST /admin/market` | Admin JWT (`token`) + `ADMIN_SECRET` (`x-admin-key`) | Validates `slug`, `symbol`, `imageUrl`, and paired `feeds` (`exchange`, `weight`, `httpsURL`, `wssURL`, weights summing to `100`), saves `Market` + `MarketFeed`, dispatches `create_market`. |
| `POST /admin/market/:marketId/retry` | Admin JWT (`token`) + `ADMIN_SECRET` (`x-admin-key`) | Re-dispatches `create_market` for an existing `Market`. |
| `POST /admin/markets/launch` | Admin JWT (`token`) + `ADMIN_SECRET` (`x-admin-key`) | Dispatches `create_market` and sends `onramp` for every Postgres `User.balance`. |
| `GET /positions/open`, `GET /positions/open/:marketId` | JWT (`token`) | Returns authenticated user's open positions from engine. |
| `GET /risk/insurance-fund` | None | Returns the global Insurance Fund balance, high-water mark, inflows, and ADL/liquidation counters. |
| `GET /risk/liquidations` | JWT (`token`) | Returns authenticated user's liquidation and ADL records (optional `marketId`, `limit`). |

## Unimplemented Stubs

- `src/services/marketData.service.ts` and commented `GET /equity/available`, `GET /fills`, `GET /orders/*`, `GET /positions/closed/:marketId` handlers are placeholders.

## Pending and Expired Operations

Engine request timeouts return HTTP `202` with `{ status: "pending", message: "Operation is pending", operationId }`. They do not imply cancellation or rollback. The frontend polls the protected operation-status endpoint for up to sixty seconds without resubmitting the mutation. Confirmed rejection/expiration is shown as an error; a still-unresolved operation remains pending, with its reference retained in session storage.

An unexecuted order, deposit, or engine configuration command expires after ten seconds. Completed changes remain committed even if their reply was late. Cancellations remain eligible. Market catalog metadata is saved before engine initialization and is retained for explicit retry if initialization expires; it does not imply that the engine accepted the market. Launch is a multi-step initialization flow, so a pending response identifies its current command rather than promising all later steps completed.

Run one backend reply consumer instance. Replicated consumers need projection versioning/fencing before safely applying absolute balances concurrently. Business deposit identifiers and automatic reconciliation are intentionally deferred.

## Admin authorization

All `/admin/*` requests require a signed-in user's JWT in `token`, a current `User.isAdmin = true` database record, and `ADMIN_SECRET` in `x-admin-key`. The combined `isAdmin` middleware runs after `authMiddleware` at router level. Key-only access is rejected. Missing/invalid JWTs return 401, insufficient privileges or invalid keys return 403, missing server key returns 500, and database verification failures return 503.

`GET /auth/me` returns `{ status, user: { id, username, email, isAdmin } }` with no caching. The admin console checks this endpoint before showing controls. Admin status is checked again on every privileged request.

`GET /operations/:operationId` requires a JWT. Owners can read their own operations without a key. Reading other users' operations or operations without a user requires admin status and `x-admin-key`. Frontend pending-operation polling forwards both credentials for admin actions.

To grant or revoke privileges, use the controlled database script documented in `packages/db/README.md`. Signup cannot grant admin privileges. The legacy live integration suite requires `TEST_ADMIN_TOKEN` containing an existing administrator's JWT in addition to `ADMIN_SECRET`.
