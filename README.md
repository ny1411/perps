# Perps

Bun + Turborepo monorepo for a perpetuals DEX prototype with an in-memory matching engine, Express API gateway, external mark-price indexer, WebSocket fan-out server, and React/Vite terminal.

## Workspace Layout

| Path | Role | Stack |
| --- | --- | --- |
| [apps/backend](apps/backend/README.md) | HTTP API (`:3000`), auth, onramp, market admin, Redis RPC | Bun, Express 5, Prisma (`pg`), Redis, Decimal.js, JWT |
| [apps/engine](apps/engine/README.md) | Orderbooks, balances, matching, snapshots & replay | Bun, Redis Streams, Decimal.js |
| [apps/ws](apps/ws/README.md) | External depth indexer → `markPrice` (`market_update`) | Bun, WebSocket, `db`, Redis |
| [apps/client-ws](apps/client-ws/README.md) | Client WebSocket server (`:8080`) for depth, trades, balances | Bun, `ws`, Redis Streams, JWT |
| [apps/frontend](apps/frontend/README.md) | Trading terminal, dashboard, market admin & onramp UI (`:5173`) | React 19, Vite 6, Tailwind CSS, React Router 7 |
| [packages/commons](packages/commons/README.md) | Shared Redis command/reply TypeScript types (`ToEngine`, `EngineReply`) | TypeScript |
| [packages/db](packages/db/README.md) | PostgreSQL client, migrations, Prisma error helper (`User`, `Market`) | Prisma 7, `@prisma/adapter-pg`, `pg` |
| [packages/eslint-config](packages/eslint-config/README.md) | Shared ESLint flat configs | ESLint |
| `packages/typescript-config` | Shared `tsconfig.json` bases (`base`, `nextjs`, `react-library`) | TypeScript |
| `packages/ui` | Starter React UI components (`button`, `card`, `code`, currently unused) | React 19 |

## Prerequisites & Environment

- **Runtime / Infra:** Bun `1.3.0`, Node `>=24`, PostgreSQL, Redis (`localhost:6379` default).
- **Env vars:**
  - `DATABASE_URL` — PostgreSQL connection string (`packages/db`, `apps/backend`, `apps/ws`).
  - `PUBLIC_JWT_SECRET` — JWT signing/verification secret (`apps/backend`, `apps/client-ws`).
  - `ADMIN_SECRET` — Extra admin verification secret sent in `x-admin-key` after JWT and database admin verification (`apps/backend` `/admin/*`).
  - `SNAPSHOT_VERSION` — Snapshot schema tag required by `apps/engine` to save/restore state.

## Commands

```bash
bun install
bun run build        # turbo run build
bun run dev          # turbo run dev (starts apps with a dev script)
bun run lint         # turbo run lint
bun run check-types  # turbo run check-types
bun run format       # prettier --write "**/*.{ts,tsx,md}"
```

Run services without a `dev` script directly (`apps/engine` and `apps/client-ws`):

```bash
bun run apps/engine/index.ts
bun run apps/client-ws/index.ts
```

See [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md) for the end-to-end data flow, Redis stream contracts, and current implementation gaps, and [deploy/README.md](deploy/README.md) for the NGINX and Docker Compose deployment flow.
