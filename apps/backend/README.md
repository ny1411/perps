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
| `GET /operations/:operationId` | Owner JWT or `ADMIN_SECRET` (`token`) | Reads the original operation: pending, or its committed reply and HTTP response. No mutation is retried. |
| `POST /auth/signup` | None | Creates `User` (`username`, `email`, `password.length >= 8`). |
| `POST /auth/signin` | None | Validates credentials and returns 1h JWT (`{ userId }`). |
| `GET /dashboard` | JWT (`token`) | Lists `Market` records (`id`, `slug`, `symbol`, `imageUrl`) from Postgres. |
| `GET /account` | JWT (`token`) | Returns safe profile fields (`id`, `username`, `email`) and an engine account snapshot (`userId`, `availableBalance`, `lockedBalance`, `positions`). Decimal balances remain strings. Returns 503 if the engine times out. |
| `POST /onramp` | JWT (`token`) | Dispatches a deposit delta and initialization balance to the engine. The durable reply consumer projects the committed total to Postgres before resolving the waiter. |
| `POST /orders` | JWT (`token`) | Validates `marketId`, `orderType` (`limit`/`market`), `side` (`buy`/`sell`), `qty > 0`, `leverage >= 1`, `time_in_force` (`gtc`/`ioc`/`fok` for limit; `ioc`/`fok` for market), optional `price`; dispatches `create_order`. |
| `DELETE /orders` | JWT (`token`) | Verifies user exists in Postgres, validates `orderId` (`order-*`), dispatches `cancel_order`. |
| `POST /admin/market` | `ADMIN_SECRET` (`token`) | Validates `slug`, `symbol`, `imageUrl`, and paired `feeds` (`exchange`, `weight`, `httpsURL`, `wssURL`, weights summing to `100`), saves `Market` + `MarketFeed`, dispatches `create_market`. |
| `POST /admin/market/:marketId/retry` | `ADMIN_SECRET` (`token`) | Re-dispatches `create_market` for an existing `Market`. |
| `POST /admin/markets/launch` | `ADMIN_SECRET` (`token`) | Dispatches `create_market` and sends `onramp` for every Postgres `User.balance`. |
| `GET /positions/open`, `GET /positions/open/:marketId` | JWT (`token`) | Returns authenticated user's open positions from engine. |
| `GET /risk/insurance-fund` | None | Returns the global Insurance Fund balance, high-water mark, inflows, and ADL/liquidation counters. |
| `GET /risk/liquidations` | JWT (`token`) | Returns authenticated user's liquidation and ADL records (optional `marketId`, `limit`). |

## Unimplemented Stubs

- `src/services/marketData.service.ts` and commented `GET /equity/available`, `GET /fills`, `GET /orders/*`, `GET /positions/closed/:marketId` handlers are placeholders.

## Pending and Expired Operations

Engine request timeouts return HTTP `202` with `{ status: "pending", message: "Operation is pending", operationId }`. They do not imply cancellation or rollback. The frontend polls the protected operation-status endpoint for up to sixty seconds without resubmitting the mutation. Confirmed rejection/expiration is shown as an error; a still-unresolved operation remains pending, with its reference retained in session storage.

An unexecuted order, deposit, or engine configuration command expires after ten seconds. Completed changes remain committed even if their reply was late. Cancellations remain eligible. Market catalog metadata is saved before engine initialization and is retained for explicit retry if initialization expires; it does not imply that the engine accepted the market. Launch is a multi-step initialization flow, so a pending response identifies its current command rather than promising all later steps completed.

Run one backend reply consumer instance. Replicated consumers need projection versioning/fencing before safely applying absolute balances concurrently. Business deposit identifiers and automatic reconciliation are intentionally deferred.
