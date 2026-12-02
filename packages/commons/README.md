# Commons (`packages/commons`)

TypeScript-only workspace package defining the Redis Stream message contracts between `apps/backend`, `apps/ws`, and `apps/engine`.

## Exports (`index.ts`)

- **`ToEngine`**: union of commands consumed from Redis stream `engine`:
  - `onramp`: `{ userId, amount }`
  - `create_order` (`CreateOrderCommand`): `{ orderId, userId, marketId, side: 'buy' | 'sell', qty, leverage? }` + either `{ type: 'limit', price, time_in_force?: 'gtc' | 'ioc' | 'fok' }` or `{ type: 'market', time_in_force?: 'ioc' | 'fok' }`
  - `cancel_order`: `{ marketId, orderId, userId }`
  - `create_market`: `{ marketId, symbol, feeds }` (`feeds`: paired `{ exchange, weight, httpsURL, wssURL }` entries summing to `100`)
  - `market_update`: `{ marketId, indexPrice, updatedAt, isOracleHealthy?, activeFeedCount?, fundingRate? }`
  - `get_positions`: `{ userId, marketId? }`
  - `get_user_fees`: `{ userId }`
- **Fee Schedule (`fees.ts`):** `DEFAULT_FEE_TIERS` (11 tiers from `$0` to `>= $250M`), `DEFAULT_FUNDING_FEE_RATE` (`'0'`), `DEFAULT_LIQUIDATION_FEE_RATE` (`'0.01'`), `resolveFeeTierForVolume`.
- **Exchange Registry (`exchangeRegistry.ts`)**: `EXCHANGE_REGISTRY`, `validateMarketFeeds`, `serializeEngineMessage`, `deserializeEngineMessage`.
- **`Result`**: `{ orderId, status: 'Open' | 'PartiallyFilled' | 'Filled' | 'Closed', filledQty, remainingQty, fills }`.
- **`EngineReply`**: `{ loopbackId, status?: 'accepted' | 'rejected', message?, orderId?, initialMargin?, result?, balanceUpdates?, positions?, feeProfile?, feeVault? }` returned via stream `to-backend`.
