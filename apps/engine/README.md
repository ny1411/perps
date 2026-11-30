# Engine (`apps/engine`)

In-memory matching and balance engine consuming Redis Stream commands (`engine`) and publishing RPC replies (`to-backend`) and state snapshots (`client-ws`).

## Stack & Env

- **Stack:** Bun, `redis` (Streams), `decimal.js` (`precision: 40`), `commons`.
- **Env:** `SNAPSHOT_VERSION` (required to write/restore snapshots).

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
   - `sendBalanceDataToClientWebSocket()`: every `1s`, pushes `user_snapshot` (`availableBalance`, `lockedBalance`) for every user to `client-ws`.

## Command Handling (`src/application/commands/`)

- `create_market`: initializes `Orderbook` (`bids`, `asks`, `lastTradedPrice: -1`, `markPrice: null`, `indexPrice: null`, `isOracleHealthy: false`, `fundingRate: '0'`, `fundingPeriodHours: 1`, `biasSamples: []`, `feeds`, `marketId`, `symbol`).
- `onramp`: sets `balances` (`{ available, locked }`); for existing users, `available = message.amount - locked`.
- `market_update`: applies `indexPrice` from `apps/ws`, computes `Price 1`, `Price 2` (30s 1-second bias MA divided by 30), and `markPrice = median(Price 1, Price 2, Contract Price)`, or marks the market's oracle unhealthy to trigger a global order freeze.
- `create_order`: rejects all new orders across the engine while any market lacks a fresh active price feed (`isOracleHealthy`, `indexPrice`, `markPrice`, `<= 60s` age).
  - `limit`: validates positive decimal `price`, `qty`, `leverage >= 1`, `time_in_force` (`gtc` | `ioc` | `fok`); reserves `price * qty / leverage` from `available` to `locked`; matches via `matchLimitOrder` (price-time FIFO); refunds unfilled `ioc` margin; rests unfilled `gtc` remainder.
  - `market`: requires `available > 0`, `leverage >= 1`, `time_in_force` (`ioc` | `fok`); matches via `matchMarketOrder` within `±2.5%` of authoritative `orderbook.markPrice` (falling back to `indexPrice` if `markPrice` is `null`), locking `price * fillQty / leverage` per fill.
- `cancel_order`: removes resting order by `orderId` + `userId` and returns proportional `initialMargin` to `available`.

## Current Engine Gaps

- **No positions or fill settlement:** `positions` state, persistent/streamed fills (`trade` events to `client-ws`), limit price-improvement margin refunds, realized PnL settlement, and maker/taker fees are not implemented.
- **No perps risk/funding:** `indexPrice`, funding rate calculation/settlement, max leverage caps, maintenance margin, and liquidations are absent; `orderbook.markPrice` is stored but unused during matching.
- **Known baseline bugs:** Limit `fok` rejection leaks locked `initialMargin` and replies `accepted`; `matchLimitOrder`/`matchMarketOrder` swap `'Closed'` and `'Filled'` statuses; `marketMatchMaker` crashes if either book side is empty; `cancelOrder` omits `await` on `removeOrder` and doesn't decrement `offer.availableQty`; `replayFromLastProcessedId` doesn't advance its local `lastProcessedId` inside the `while (true)` pagination loop.
