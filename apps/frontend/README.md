# Frontend (`apps/frontend`)

React 19 + Vite 6 + Tailwind CSS trading terminal, dashboard, collateral deposit, and market-admin UI (`:5173`).

## Stack

- React 19, TypeScript, Vite 6 (`vite.config.ts`), Tailwind CSS v3, `react-router-dom` v7, `framer-motion`, `lucide-react`.

## Run

```bash
bun install
bun run dev          # vite on port 5173
bun run build        # tsc -b && vite build
bun run check-types  # tsc --noEmit
```

Frontend API requests use `/api` (for example, `/api/dashboard`). Vite strips that prefix when forwarding requests to `http://localhost:3000`. Page routes such as `/dashboard` and `/admin` remain with React, including direct navigation and reload. Production hosting must provide the same `/api` forwarding rule.

## Routes (`src/App.tsx`)

- `/`: `LandingPage` + `AuthModal` (signup/signin against `/auth/signup`, `/auth/signin`, stores JWT in `localStorage` `perps_token` and passes it in header `token`).
- Protected (`ProtectedRoute`): `/dashboard`, `/markets` (`BackpackDashboard`), `/admin` (`AdminPage` — create, retry, launch markets), `/profile` (`ProfilePage` — `/onramp`), `/trade`, `/:marketSlug` (`TradingTerminal`).

## Remaining Implementation & Current Mismatches

- **Account snapshots:** Dashboard, trading terminal, and profile fetch authenticated `GET /account` on load, WebSocket reconnect, and after deposits. Private `user_snapshot` events keep balances and positions live. Deposits refresh authoritative balances instead of adding to local state.
- **WebSocket gaps (`src/services/websocket.ts`):** `MarketDataClient` connects to `ws://localhost:8080` and subscribes to `depth.<symbol>` and `trade.<symbol>`, but only parses `orderbook_snapshot`—it does not send `AUTH`, subscribe to `balance`, or consume live `trade` frames. When disconnected, it runs a client-side simulated book/trade feed.
- **Simulated / local UI state:** `TradingTerminal` and `OrderForm` fall back to hardcoded `DEFAULT_MARKETS` (including mock TradFi entries in `MarketsTable`), optimistically populate `positions`/`openOrders` locally on order submission, and ignore TP/SL inputs (`OrderForm`).
- **UI placeholders & unused files:** `PositionsTable` disables position closing (`Close unavailable`) and shows a placeholder for `Trade History`; `BackpackDashboard` `lend`/`bp` tabs are placeholders; `apps/frontend/main.js` and `apps/frontend/static/` are legacy unused static assets alongside the Vite app (`index.html`, `styles.css`, `src/`).

Admin controls verify `/auth/me` before displaying. Admin mutations and their `/operations/:operationId` polling use the signed-in JWT in `token` plus the entered `ADMIN_SECRET` in `x-admin-key`. The extra key stays in component memory and is not persisted to browser storage. The server checks database admin status on every privileged request.
