# Engine (`apps/engine`)

In-memory matching and balance engine consuming Redis Stream commands (`engine`) and publishing RPC replies (`to-backend`) and state snapshots (`client-ws`).

## Stack & Env

- **Stack:** Bun, `redis` (Streams), `decimal.js` (`precision: 40`), `commons`.
- **Env:** `SNAPSHOT_VERSION` (required to write/restore snapshots); optional fee overrides `MAKER_FEE_RATE`, `TAKER_FEE_RATE`, `FUNDING_FEE_RATE` (default `0`), `LIQUIDATION_FEE_RATE` (default `0.01`), `FEE_TIERS_JSON`.

## Run

```bash
bun install
bun run index.ts
```

## Startup & Runtime Loops (`index.ts`)

1. `restoreFromSnapshot()` loads the newest `src/infrastructure/snapshot/data/snapshot-*.json` matching `SNAPSHOT_VERSION`.
2. Ensures Redis consumer groups `engine` (on stream `engine`) and `client-ws` (on stream `client-ws`).
3. `replayFromLastProcessedId()` replays `engine` stream entries newer than `lastProcessedId`, acknowledges them, and advances the consumer group ID.
4. Schedules `saveToSnapshots()` every `10` minutes and runs three concurrent loops:
   - `readFromEngineQueue()`: blocks on `engine` (`xReadGroup`, `COUNT: 1`), dispatches `processEngineMessage`, calls `xAck`, updates `lastProcessedId`.
   - `sendMarketDataToClientWebSocket()`: every `1s`, pushes `orderbook_snapshot` for every market to `client-ws`.
   - `sendBalanceDataToClientWebSocket()`: every `1s`, pushes `user_snapshot` (`availableBalance`, `lockedBalance`, `positions`) for every user to `client-ws`.

## Fee Schedule & Vault (`src/domain/fees.ts`, `src/domain/settlements.ts`)

- **Volume-Tiered Maker/Taker Fees:** Uses 11 rolling 30-day notional volume tiers from `Tier 1` (`$0`: `0.020%` maker / `0.050%` taker) through `Tier 2` (`>= $500,000`: `0.019%` / `0.045%`) up to `VIP 5` (`>= $250,000,000`: `0.000%` / `0.015%`). Both maker and taker fills increment 30d user volume; deducted trading fees are accumulated in `feeVault` (persisted in snapshots) for future Insurance Fund allocation.
- **Funding Rate Fees:** `0%` (`FUNDING_FEE_RATE = '0'`); hourly funding settlements are pure peer-to-peer transfers.
- **Liquidation Fees (`1.0%`), Insurance Fund & ADL (`src/domain/risk/`):** Implemented with isolated-margin-only accounting, dynamic Hyperliquid maintenance margin `l = 1 / (2 * 50) = 0.01`, uncapped orderbook liquidation up to bankruptcy price (`1.0%` liquidation fee), `2/3 * MM` Insurance Fund Liquidator Vault backstop, Binance ADL ranking (`PnL% * EffectiveLeverage` / `PnL% / EffectiveLeverage` at bankruptcy price) when the global Insurance Fund drops below `50%` of its high-water mark or `0`, and `to-backend` `balanceUpdates` emission for Postgres `User.balance` sync.

## Command Handling (`src/application/commands/`)

- `create_market`: initializes `Orderbook` (`bids`, `asks`, `lastTradedPrice: -1`, `markPrice: null`, `indexPrice: null`, `isOracleHealthy: false`, `fundingRate: '0'`, `fundingPeriodHours: 1`, `maxLeverage: 50`, `impactMarginNotional: '2000'`, `biasSamples: []`, `feeds`, `marketId`, `symbol`).
- `onramp`: sets `balances` (`{ available, locked }`); for existing users, `available = message.amount - locked`.
- `market_update`: applies `indexPrice` from `apps/ws`, samples instantaneous premium index using `$2,000` Impact Margin Notional (`indexPrice` fallback when depth `< $2,000`), computes `Price 1`, `Price 2` (30s 1-second bias MA divided by 30), and `markPrice = median(Price 1, Price 2, Contract Price)`, or marks the market's oracle unhealthy to trigger a global order freeze. On 1-hour period crossings with gap `<= 60s`, computes the hourly funding rate (`8h` formula clamped to `±0.75%` before `÷ 8`), updates `orderbook.fundingRate`, and settles open positions (deducting `available` then `position.margin`); skips missed settlements when gap `> 60s`.
- `create_order`: rejects all new orders across the engine while any market lacks a fresh active price feed (`isOracleHealthy`, `indexPrice`, `markPrice`, `<= 60s` age).
  - `limit`: validates positive decimal `price`, `qty`, `1 <= leverage <= 50`, `time_in_force` (`gtc` | `ioc` | `fok`); reserves `price * qty / leverage` from `available` to `locked`; matches via `matchLimitOrder` (price-time FIFO); refunds unfilled `ioc` margin; rests unfilled `gtc` remainder.
  - `market`: requires `available > 0`, `1 <= leverage <= 50`, `time_in_force` (`ioc` | `fok`); matches via `matchMarketOrder` within `±2.5%` of authoritative `orderbook.markPrice` (falling back to `indexPrice` if `markPrice` is `null`), locking `price * fillQty / leverage` per fill.
- `cancel_order`: removes resting order by `orderId` + `userId` and returns proportional `initialMargin` and `remainingFeeReserve` to `available`.

## Current Engine Gaps

- **Persistence boundary:** Orders, fills, positions, 30d user volumes, `feeVault`, `insuranceFund`, and `liquidationHistory` are stored in engine memory and persisted in snapshots rather than Postgres; `User.balance` is synced to Postgres via `to-backend` `balanceUpdates`.
- **Known baseline bugs:** Limit `fok` rejection leaks locked `initialMargin` and replies `accepted`; `matchLimitOrder`/`matchMarketOrder` swap `'Closed'` and `'Filled'` statuses; `marketMatchMaker` crashes if either book side is empty; `cancelOrder` omits `await` on `removeOrder` and doesn't decrement `offer.availableQty`; `replayFromLastProcessedId` doesn't advance its local `lastProcessedId` inside the `while (true)` pagination loop.
