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

- `src/app.ts`: Express app (`express.json()`, `requireJsonObjectBody` on `POST`/`PUT`/`PATCH`/`DELETE`), mounts `/auth`, `/orders`, `/admin`, `/positions`, `/risk`.
- `src/middleware/authMiddleware.ts`: verifies JWT in `req.headers.token` (`PUBLIC_JWT_SECRET`) → `req.userId`.
- `src/infrastructure/redis/engineQueue/`: `sendToEngineQueue` adds `{ loopbackId, ...command }` to stream `engine` and waits up to `10000`ms for a matching `loopbackId` on stream `to-backend` (consumer group `backend-<random>`).
- `src/utils/userQueue.ts`: `runForUser(userId, task)` serializes per-user `/onramp` requests.

## Endpoints

| Route | Auth | Description |
| --- | --- | --- |
| `POST /auth/signup` | None | Creates `User` (`username`, `email`, `password.length >= 8`). |
| `POST /auth/signin` | None | Validates credentials and returns 1h JWT (`{ userId }`). |
| `GET /dashboard` | JWT (`token`) | Lists `Market` records (`id`, `slug`, `symbol`, `imageUrl`) from Postgres. |
| `POST /onramp` | JWT (`token`) | Adds positive `amount` to `User.balance`, dispatches `onramp` (new total) to engine, persists total on `accepted`. |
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
