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

1. Ensure the engine consumer group exists, then restore the newest version-compatible disk snapshot. Invalid snapshots stop startup rather than silently starting empty.
2. Restore committed state records from `engine-commits` after the snapshot checkpoint. These records contain exact fills, timestamps, balances, resting orders, funding, liquidation history, fees, and insurance state; recovery does not rerun completed commands.
3. Process retained `engine` entries without committed outcomes as first executions, applying their deadline policy. Acknowledge the restored/processed prefix and advance the consumer group cursor.
4. Start the live command reader, ten-minute disk snapshots, and one-second market/user broadcasts only after recovery finishes.

## Deadlines and Recovery

- Backend producers assign `submittedAt` and `expiresAt` using server time. First execution must start before the ten-second deadline for orders, deposits, market initialization/configuration, and queries. Legacy messages use the Redis enqueue timestamp. A reply timeout is separate from this execution deadline.
- `cancel_order` has no execution deadline and remains eligible after restart. It can remove only the remaining resting quantity; it never reverses fills.
- Oracle messages already carry `updatedAt`. Unprocessed ticks ten seconds old, future/invalid ticks, and non-increasing per-market timestamps are rejected. Previously committed oracle effects are restored exactly, including funding and liquidations.
- Accepted resting GTC orders survive restart. Their submission deadlines do not expire an already accepted order.
- Command execution buffers outgoing Redis messages. A Lua commit validates target types, the prior checkpoint, and the next source-stream entry, then records resulting state, operation outcome, and outgoing replies/trades together. No success is published before commit. An ambiguous/failed commit stops the engine; recovery determines whether it committed.
- Commands, snapshots, and periodic broadcasts share a lock. Snapshots therefore describe a complete committed prefix and are written through a synced temporary file followed by rename.
- Recovery compares the checkpoint with Redis's `last-generated-id`, not the newest surviving entry. This handles the historic timeout-driven XDEL bug when the snapshot already contains the deleted commands. Missing history beyond the recovered checkpoint stops startup; no balances or snapshots are automatically reset.
- Retain `engine`, `engine-commits`, and operation outcomes. There is no timeout-based XDEL or automatic trimming. This initial journal stores a full detached state per command, favoring straightforward recovery; its storage/write cost needs compaction or state-delta optimization before high-volume use.
- This implements application-process restart recovery with retained Redis data. Redis persistence/backups, disaster recovery, unique external deposit references, cross-submission deduplication, and operator reconciliation remain separate work. A snapshot cannot reconstruct missing post-snapshot history deleted before this journal was introduced.

## Recovery Tests

Run test files in separate Bun processes because the existing suites use module mocks. `tests/recovery.test.ts` covers deadlines, the original snapshot/stream-tail regression, committed deposits, resting orders, exact fill identities, liquidation/accounting restoration, and fail-stop behavior.

The optional Redis script integration test uses UUID-prefixed temporary keys and removes them in `finally`:

```powershell
$env:RUN_REDIS_RECOVERY_TESTS = '1'
bun test tests/journal-redis.test.ts
```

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

- **Persistence boundary:** Orders, fills, positions, 30d user volumes, `feeVault`, `insuranceFund`, and `liquidationHistory` are stored in engine memory and persisted in snapshots plus the Redis commit journal rather than Postgres; `User.balance` is synced to Postgres via `to-backend` `balanceUpdates`.
- **Known baseline bugs:** Limit `fok` rejection leaks locked `initialMargin` and replies `accepted`; `matchLimitOrder`/`matchMarketOrder` swap `'Closed'` and `'Filled'` statuses; `marketMatchMaker` crashes if either book side is empty; `cancelOrder` omits `await` on `removeOrder` and doesn't decrement `offer.availableQty`.
