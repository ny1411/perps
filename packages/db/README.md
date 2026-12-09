# Database (`packages/db`)

PostgreSQL access layer using Prisma 7 (`@prisma/adapter-pg` + `pg`).

## Env & Exports

- **Env:** `DATABASE_URL` (`index.ts`, `prisma.config.ts`).
- **Exports (`package.json`):**
  - `.` (`index.ts`): `prisma` (`PrismaClient` with `PrismaPg` adapter) and `Prisma` types.
  - `./handleErrors` (`handleErrors.ts`): `getPrismaErrorDetails(error)` mapping Prisma error codes (`P1000`–`P2025`, initialization/unknown errors) to HTTP status codes and messages.

## Active Schema Models (`prisma/schema.prisma`)

- **`User`**: `id` (UUID), `username`, `email` (unique), `password`, `balance` (decimal string, default `"0"`), `isAdmin` (boolean, default `false`), `createdAt`, `updatedAt`.
- **`Market`**: `id` (UUID), `slug` (unique), `symbol`, `imageUrl`, `feeds` (`MarketFeed[]`), `createdAt`, `updatedAt`.
- **`MarketFeed`**: `id` (UUID), `marketId`, `exchange`, `wssURL`, `httpsURL`, `weight`, `createdAt`, `updatedAt` (`@@unique([marketId, exchange])`).

## Commands

```bash
bun install
bunx prisma generate
bunx prisma migrate deploy
```

## Admin access

Migration `20261209000000_add_user_is_admin` adds `User.isAdmin` with a non-null default of `false`. It does not promote any existing account.

From `packages/db`, using the configured `DATABASE_URL`, explicitly grant or revoke access by immutable user ID:

```bash
bun run scripts/set-admin.ts <user-id> true
bun run scripts/set-admin.ts <user-id> false
```

This script requires database access and has no public HTTP endpoint. The backend checks the current database value on each privileged request, so revocation does not require JWT expiration. Admin requests also require the backend's `ADMIN_SECRET` in `x-admin-key`.
