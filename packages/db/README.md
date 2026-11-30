# Database (`packages/db`)

PostgreSQL access layer using Prisma 7 (`@prisma/adapter-pg` + `pg`).

## Env & Exports

- **Env:** `DATABASE_URL` (`index.ts`, `prisma.config.ts`).
- **Exports (`package.json`):**
  - `.` (`index.ts`): `prisma` (`PrismaClient` with `PrismaPg` adapter) and `Prisma` types.
  - `./handleErrors` (`handleErrors.ts`): `getPrismaErrorDetails(error)` mapping Prisma error codes (`P1000`–`P2025`, initialization/unknown errors) to HTTP status codes and messages.

## Active Schema Models (`prisma/schema.prisma`)

- **`User`**: `id` (UUID), `username`, `email` (unique), `password`, `balance` (decimal string, default `"0"`), `createdAt`, `updatedAt`.
- **`Market`**: `id` (UUID), `slug` (unique), `symbol`, `imageUrl`, `feeds` (`MarketFeed[]`), `createdAt`, `updatedAt`.
- **`MarketFeed`**: `id` (UUID), `marketId`, `exchange`, `wssURL`, `httpsURL`, `weight`, `createdAt`, `updatedAt` (`@@unique([marketId, exchange])`).

## Commands

```bash
bun install
bunx prisma generate
bunx prisma migrate deploy
```
