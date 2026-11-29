# Backend Guidelines (`apps/backend`)

- **Runtime & Package Manager:** Run and install dependencies with Bun (`bun install`, `bun run dev`, `bun run src/index.ts`). Bun loads `.env` automatically.
- **Actual Stack (do not replace without explicit request):**
  - HTTP server: **Express 5** (`src/app.ts`, mounted via `src/index.ts` on port `3000`).
  - Database: **PostgreSQL via `db` workspace package** (Prisma 7 + `@prisma/adapter-pg` + `pg`, currently using `User` and `Market` models).
  - Queue/RPC: **Redis Streams (`redis` package)** via `sendToEngineQueue` (`engine` stream) and `readFromEngineQueue` (`to-backend` stream).
  - Auth & Math: `jsonwebtoken` (`req.headers.token` verified with `PUBLIC_JWT_SECRET`) and `decimal.js` (`src/utils/money.ts`).
- **Scope Note:** Frontend uses React + Vite (`apps/frontend`) and WebSocket fan-out uses `ws` (`apps/client-ws`); keep shared contract changes aligned with `packages/commons`.
