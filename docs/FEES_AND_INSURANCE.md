# Fee Schedule & Insurance Fund Preparation

This document specifies the exchange fee model implemented in `packages/commons` and `apps/engine`, and describes how deducted fees are accumulated ahead of the Insurance Fund and Liquidation Engine implementations. (Backend and frontend do not query or expose fees data.)

---

## 1. Volume-Tiered Maker & Taker Trading Fees

Trading fees are calculated per fill (`notional * feeRate`, rounded down to 20 decimal places) based on each participant's **rolling 30-day futures notional trading volume** (`sum(price * qty)` across all maker and taker fills within the last 30 days / `2,592,000,000` ms).

- Both maker and taker fills count toward a user's 30-day notional volume.
- Volume is evaluated prior to settling each fill, then incremented by the fill's notional value (`price * qty`) at the fill timestamp.
- Entries older than 30 days expire automatically on volume lookups, new fills, and snapshot compaction.

### Fee Tier Table

| Tier | Tier ID | 30d Futures Volume (USD) | Maker Fee | Taker Fee |
| --- | --- | --- | --- | --- |
| Tier 1 | `tier_1` | `$0` | `0.020%` (`0.00020`) | `0.050%` (`0.00050`) |
| Tier 2 | `tier_2` | `>= $500,000` | `0.019%` (`0.00019`) | `0.045%` (`0.00045`) |
| Tier 3 | `tier_3` | `>= $1,000,000` | `0.018%` (`0.00018`) | `0.040%` (`0.00040`) |
| Tier 4 | `tier_4` | `>= $5,000,000` | `0.016%` (`0.00016`) | `0.035%` (`0.00035`) |
| Tier 5 | `tier_5` | `>= $10,000,000` | `0.013%` (`0.00013`) | `0.030%` (`0.00030`) |
| Tier 6 | `tier_6` | `>= $25,000,000` | `0.010%` (`0.00010`) | `0.028%` (`0.00028`) |
| VIP 1 | `vip_1` | `>= $50,000,000` | `0.010%` (`0.00010`) | `0.026%` (`0.00026`) |
| VIP 2 | `vip_2` | `>= $100,000,000` | `0.008%` (`0.00008`) | `0.024%` (`0.00024`) |
| VIP 3 | `vip_3` | `>= $150,000,000` | `0.005%` (`0.00005`) | `0.022%` (`0.00022`) |
| VIP 4 | `vip_4` | `>= $200,000,000` | `0.000%` (`0`) | `0.020%` (`0.00020`) |
| VIP 5 | `vip_5` | `>= $250,000,000` | `0.000%` (`0`) | `0.015%` (`0.00015`) |

> **Note:** VIP 5 uses `0.00015` (`0.015%`) taker rate as defined in `DEFAULT_FEE_TIERS`.

### Order Reserve & Settlement Behavior

- **Limit Orders (`create_order`):**
  - Immediate (`ioc`/`fok`) limit orders reserve upfront fee at `max(tier.makerFeeRate, tier.takerFeeRate)`.
  - Resting (`gtc`) limit orders reserve upfront fee at `max(tier.makerFeeRate, tier.takerFeeRate, tier_1.makerFeeRate)` (`0.00020` floor) so 30-day volume expiry while resting cannot push `available` negative upon fill.
  - On fill, `settleFills` releases the reserved fee from `balance.locked`, charges the actual role-based fee (`makerFeeRate` or `takerFeeRate` for the user's current tier) from `balance.available`, and credits the exact deducted fee to `feeVault`.
- **Market Orders (`create_order`):**
  - `matchMarketOrder` sizes fillable quantity against `available` using the incoming user's current tier `takerFeeRate` (`margin + takerFee`), and `settleFills` deducts and credits that fee to `feeVault`.

---

## 2. Funding Rate Fees

- **Rate:** **`0%`** (`DEFAULT_FUNDING_FEE_RATE = '0'`).
- **Behavior:** Hourly funding settlements (`settleMarketFunding`) are strictly **peer-to-peer** between long and short positions (`fundingFee: '0'` in `FundingSettlementResult`). No protocol fee or insurance cut is skimmed from funding payments.

---

## 3. Liquidation Fees & Insurance Fund

- **Liquidation Clearance Fee Rate:** **`1.0%`** (`DEFAULT_LIQUIDATION_FEE_RATE = '0.01'`) per orderbook liquidation fill (`fillNotional * 0.01`, capped by positive equity remaining after close PnL).
- **Liquidation Waterfall (`apps/engine/src/domain/risk/liquidation.ts`):**
  - Isolated-margin-only (`position.margin` is the sole collateral backing the position; `balance.available`, other positions, and voluntary close losses beyond `position.margin` never drain `available`).
  - Dynamic maintenance margin fraction `l = 1 / (2 * maxLeverage)` with `maxLeverage = 50` (`l = 0.01` / `1.0%`, `100x` maintenance leverage), using Hyperliquid's liquidation price formula `P_liq = P - side * MA / (Q * (1 - l * side))`.
  - Triggers when `MarginAvailable <= 0`: attempts an immediate 100% market-order fill on the orderbook uncapped down to bankruptcy price `P_bank`.
  - If unfilled and equity `< (2/3) * MaintenanceMargin`, the global Insurance Fund acts as the Liquidator Vault: captures positive bankruptcy surpluses or absorbs bad debt up to `50%` of its high-water mark (`adlThresholdRatio = 0.5`).
  - Whenever bad debt would push the Insurance Fund below `50%` of its high-water mark or below `0`, Binance-style ADL (`PnL% * EffectiveLeverage` when `PnL >= 0`, `PnL% / EffectiveLeverage` when `PnL < 0`, `EffectiveLeverage` upper-clamped to `50`) closes against highest-ranked opposite-side positions at the bankrupt position's bankruptcy price.
  - Emits `balanceUpdates` to stream `to-backend` so Postgres `User.balance` syncs automatically after liquidation/ADL.

## 4. Fee Vault & Insurance Fund Accounting (`feeVault`, `insuranceFund`)

100% of trading fees deducted during `settleFills`, 100% of liquidation fees, and all positive bankruptcy surpluses flow directly into the global `insuranceFund` (`apps/engine/src/domain/risk/insuranceFund.ts`) while `feeVault` maintains per-market fee totals:

- `totalBalance`: Total accumulated fees held by the engine (ready to fund the Insurance Fund / protocol treasury split).
- `totalTradingFees`, `totalMakerFees`, `totalTakerFees`
- `totalFundingFees` (`"0"` under `0%` funding fee policy)
- `totalLiquidationFees` (`"0"` until liquidation is implemented)
- `byMarket[marketId]`: Per-market fee breakdown.

Both `userVolumes`, `feeVault`, `insuranceFund`, `liquidationHistory`, and Insurance Fund vault positions (`__INSURANCE_FUND__`) are persisted in engine snapshots (`apps/engine/src/infrastructure/snapshot/snapshot.ts`) and rebuilt deterministically on Redis stream replay.

---

## 5. Environment Configuration

All fee defaults are built in, so services start without extra env configuration. Optional overrides in `apps/engine/.env`:

```env
# Tier 1 base rate overrides (optional; defaults match Tier 1: 0.00020 / 0.00050)
MAKER_FEE_RATE='0.0002'
TAKER_FEE_RATE='0.0005'

# Funding & Liquidation fee rates (optional; defaults: 0 and 0.01)
FUNDING_FEE_RATE='0'
LIQUIDATION_FEE_RATE='0.01'

# Optional full JSON override for all volume tiers
# FEE_TIERS_JSON='[{"id":"tier_1","name":"Tier 1","min30dVolumeUsd":"0","makerFeeRate":"0.00020","takerFeeRate":"0.00050"}]'
```
