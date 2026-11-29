# Commons (`packages/commons`)

TypeScript-only workspace package defining the Redis Stream message contracts between `apps/backend`, `apps/ws`, and `apps/engine`.

## Exports (`index.ts`)

- **`ToEngine`**: union of commands consumed from Redis stream `engine`:
  - `onramp`: `{ userId, amount }`
  - `create_order` (`CreateOrderCommand`): `{ orderId, userId, marketId, side: 'buy' | 'sell', qty, leverage? }` + either `{ type: 'limit', price, time_in_force?: 'gtc' | 'ioc' | 'fok' }` or `{ type: 'market', time_in_force?: 'ioc' | 'fok' }`
  - `cancel_order`: `{ marketId, orderId, userId }`
  - `create_market`: `{ marketId, wssURL, httpsURL, symbol }`
  - `market_update`: `{ marketId, markPrice, updatedAt }`
- **`Result`**: `{ orderId, status: 'Open' | 'PartiallyFilled' | 'Filled', filledQty, remainingQty, fills }`.
- **`EngineReply`**: `{ loopbackId, status?: 'accepted' | 'rejected', message?, orderId?, initialMargin?, result? }` returned via stream `to-backend`.
