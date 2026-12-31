# Market-Maker Bot Service (`apps/bots`)

Independent service that maintains orderbook liquidity across active perpetual markets using two separate standard user accounts (`bot-buyer` and `bot-seller`).

## Behavior

- **Two independent user accounts:** Signs up and signs in separate buyer and seller accounts through `/auth/signup` and `/auth/signin` so orders match across users without hitting engine self-trade prevention.
- **User-equivalent execution:** Uses `POST /onramp`, `GET /markets`, `GET /account`, `GET /orders/open/:marketId`, `POST /orders`, `DELETE /orders`, and `client-ws` subscriptions (`depth.<symbol>`, `trade.<symbol>`, `balance`).
- **Balance maintenance:** Seeds both accounts at `100,000` (`BOT_INITIAL_BALANCE`) and refills via `/onramp` whenever balance falls below `50,000` (`BOT_MIN_BALANCE`).
- **Symmetric depth count with strong unequal-quantity skew:** Keeps `7` open bids and `7` open asks (`BOT_ORDERS_PER_SIDE`) per healthy market while rotating every `20–45s` across `symmetric`, `positive`, and `negative` skew modes (`2.5x–4.0x` size on the heavy side vs. `0.25x–0.50x` on the weak side).
- **Mark-price tracking and active sweeps:** Quotes resting levels inside `±2.0%` of `markPrice`, cancels crossed or drifted orders, and fires paced `ioc` taker trades every `1.0–2.5s` sweeping `80%–250%` of level 1 across up to 3 top levels inside `±1.8%` of `markPrice` (within the engine's `±2.5%` market order bound).

## Scripts

```bash
bun run dev
bun run start
bun run check-types
bun run test
```
