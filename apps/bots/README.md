# Market-Maker Bot Service (`apps/bots`)

Independent service that maintains orderbook liquidity across active perpetual markets using two separate standard user accounts (`bot-buyer` and `bot-seller`).

## Behavior

- **Two independent user accounts:** Signs up and signs in separate buyer and seller accounts through `/auth/signup` and `/auth/signin` so orders match across users without hitting engine self-trade prevention.
- **User-equivalent execution:** Uses `POST /onramp`, `GET /markets`, `GET /account`, `GET /orders/open/:marketId`, `POST /orders`, `DELETE /orders`, and `client-ws` subscriptions (`depth.<symbol>`, `trade.<symbol>`, `balance`).
- **Balance maintenance:** Seeds both accounts at `100,000` (`BOT_INITIAL_BALANCE`) and refills via `/onramp` whenever balance falls below `50,000` (`BOT_MIN_BALANCE`).
- **Symmetric depth count with dynamic skew:** Keeps `7` open bids and `7` open asks (`BOT_ORDERS_PER_SIDE`) per healthy market while rotating across `symmetric`, `positive`, and `negative` skew modes.
- **Mark-price tracking and spike guards:** Quotes resting levels inside `±2.0%` of `markPrice`, cancels crossed or drifted orders, and caps periodic `ioc` taker trades near the best opposite level inside the `±2.5%` market order bound.

## Scripts

```bash
bun run dev
bun run start
bun run check-types
bun run test
```
