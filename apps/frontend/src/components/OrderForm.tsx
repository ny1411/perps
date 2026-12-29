import { AnimatedInput } from "./ui/interactions";
import {
  WakeSlider,
  SlideConfirm,
  LiquidToggle,
  notify,
} from "./ui/interactions";
import React, { useEffect, useRef, useState } from "react";
import {
  computeHyperliquidRisk,
  formatPrice,
  getPricePrecision,
  type MarketInfo,
  type OrderTimeInForce,
  type Position,
  type UserSession,
} from "../types/exchange";
import { useCreateOrderMutation } from "../hooks/useExchangeQueries";
import { Sliders } from "lucide-react";

export interface SubmittedOrderOutcome {
  id: string;
  marketId: string;
  symbol: string;
  type: "limit" | "market";
  timeInForce: OrderTimeInForce;
  side: "buy" | "sell";
  price: number;
  qty: number;
  filledQty: number;
  remainingQty: number;
  status: "Open" | "PartiallyFilled" | "Filled" | "Closed";
  timestamp: string;
  initialMargin: string;
  message: string;
}

interface OrderFormProps {
  market: MarketInfo | null;
  userSession: UserSession;
  openPosition: Position | null;
  marketDataConnected: boolean;
  isOracleHealthy?: boolean;
  selectedPrice: number | null;
  onOpenAuth: () => void;
  onOpenDeposit: () => void;
  onOrderSuccess: (order: SubmittedOrderOutcome) => void;
}

const TIER1_MAKER_FEE_RATE = 0.0002;
const TIER1_TAKER_FEE_RATE = 0.0005;

export const OrderForm: React.FC<OrderFormProps> = ({
  market,
  userSession,
  openPosition,
  marketDataConnected,
  isOracleHealthy,
  selectedPrice,
  onOpenAuth,
  onOpenDeposit,
  onOrderSuccess,
}) => {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [orderType, setOrderType] = useState<"limit" | "market">("limit");
  const [timeInForce, setTimeInForce] = useState<OrderTimeInForce>("gtc");
  const [leverage, setLeverage] = useState<number>(10);
  const [price, setPrice] = useState<string>("");
  const [qty, setQty] = useState<string>("1");
  const [showRisk, setShowRisk] = useState(true);
  const createOrderMutation = useCreateOrderMutation(userSession.token);
  const loading = createOrderMutation.isPending;
  const priceDirtyRef = useRef(false);
  const maxLeverage = market?.maxLeverage || 50;
  const markPrice = market?.markPrice ?? 0;

  useEffect(() => {
    setLeverage((current) => Math.min(Math.max(1, current), maxLeverage));
  }, [market?.id, maxLeverage]);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("perps:conversion");
      if (raw && market) {
        const size = JSON.parse(raw);
        if (size.marketId === market.id) {
          setQty(String(size.qty));
          sessionStorage.removeItem("perps:conversion");
        }
      }
    } catch {
      sessionStorage.removeItem("perps:conversion");
    }
    priceDirtyRef.current = false;
    setPrice(
      markPrice > 0 ? markPrice.toFixed(getPricePrecision(markPrice)) : "",
    );
  }, [market?.id]);

  // Populate limit price once live markPrice arrives if user hasn't typed a custom price
  useEffect(() => {
    if (!priceDirtyRef.current && markPrice > 0 && !price) {
      setPrice(markPrice.toFixed(getPricePrecision(markPrice)));
    }
  }, [markPrice, price]);

  // Sync price when clicked in orderbook
  useEffect(() => {
    if (selectedPrice !== null && selectedPrice > 0) {
      priceDirtyRef.current = true;
      setPrice(selectedPrice.toFixed(getPricePrecision(selectedPrice)));
      setOrderType("limit");
    }
  }, [selectedPrice]);

  const handleOrderTypeChange = (nextType: "limit" | "market") => {
    setOrderType(nextType);
    setTimeInForce((prev) => {
      if (nextType === "market") {
        return prev === "fok" ? "fok" : "ioc";
      }
      return prev;
    });
  };

  const parsedLimitPrice = parseFloat(price);
  const effectivePrice =
    orderType === "market"
      ? markPrice
      : Number.isFinite(parsedLimitPrice) && parsedLimitPrice > 0
        ? parsedLimitPrice
        : markPrice;
  const numQty = parseFloat(qty) || 0;
  const orderValue =
    effectivePrice > 0 && numQty > 0 ? effectivePrice * numQty : 0;

  // Estimate close vs open portion against existing opposite-side position
  const oppositeQty =
    openPosition &&
    ((side === "buy" && openPosition.side === "short") ||
      (side === "sell" && openPosition.side === "long"))
      ? openPosition.size
      : 0;
  const openLegQty = Math.max(0, numQty - oppositeQty);
  const openNotional = effectivePrice > 0 ? effectivePrice * openLegQty : 0;
  const initialMargin = leverage > 0 ? openNotional / leverage : openNotional;

  const estFeeRate =
    orderType === "limit" && timeInForce === "gtc"
      ? TIER1_MAKER_FEE_RATE
      : TIER1_TAKER_FEE_RATE;
  const estFee = orderValue * estFeeRate;
  const requiredUpfront =
    openLegQty > 0 ? initialMargin + openNotional * TIER1_TAKER_FEE_RATE : 0;

  const estLiqPrice =
    effectivePrice > 0 && numQty > 0
      ? computeHyperliquidRisk({
          side: side === "buy" ? "long" : "short",
          qty: numQty,
          entryPrice: effectivePrice,
          isolatedMargin: (effectivePrice * numQty) / leverage,
          markPrice: effectivePrice,
          maxLeverage,
        }).liquidationPrice
      : 0;

  const oracleBlocked =
    isOracleHealthy === false || (market !== null && markPrice <= 0);

  const handlePercentageClick = (pct: number) => {
    if (!userSession.token) {
      onOpenAuth();
      return;
    }
    if (!userSession.balance || userSession.balance <= 0) {
      onOpenDeposit();
      return;
    }
    if (effectivePrice <= 0) {
      notify("Enter a limit price or wait for live mark price before sizing by %.", "error");
      return;
    }
    const availableForMargin = userSession.availableMargin;
    if (availableForMargin <= 0) {
      notify("No available margin to size an opening order.", "error");
      return;
    }
    const maxMargin = availableForMargin * (pct / 100);
    // Reserve room for fee as well as initial margin
    const unitCost =
      effectivePrice / leverage + effectivePrice * TIER1_TAKER_FEE_RATE;
    const calculatedQty = unitCost > 0 ? maxMargin / unitCost : 0;
    setQty(
      calculatedQty > 0 ? calculatedQty.toFixed(4).replace(/\.?0+$/, "") : "0",
    );
  };

  const handleSubmit = async (): Promise<boolean> => {
    if (loading) return false;

    if (!market) {
      notify("Select an active market first.", "error");
      return false;
    }

    if (!userSession.token) {
      onOpenAuth();
      return false;
    }

    if (!marketDataConnected) {
      notify("Live WebSocket is disconnected. Orders disabled.", "error");
      return false;
    }

    if (oracleBlocked) {
      notify("Engine orders are paused while market oracle feed is unavailable or stale.", "error");
      return false;
    }

    if (!/^\d+(\.\d+)?$/.test(qty.trim()) || numQty <= 0) {
      notify("Enter a valid positive order quantity.", "error");
      return false;
    }

    if (
      orderType === "limit" &&
      (!/^\d+(\.\d+)?$/.test(price.trim()) ||
        !Number.isFinite(parsedLimitPrice) ||
        parsedLimitPrice <= 0)
    ) {
      notify("Enter a valid positive limit price.", "error");
      return false;
    }

    if (openLegQty > 0 && requiredUpfront > userSession.availableMargin) {
      notify("Insufficient available margin for opening size + fee reserve.", "error");
      return false;
    }

    try {
      const res = await createOrderMutation.mutateAsync({
        params: {
          marketId: market.id,
          orderType,
          side,
          qty: qty.trim(),
          leverage: leverage.toString(),
          time_in_force: timeInForce,
          price: orderType === "limit" ? price.trim() : undefined,
        },
        onPending: () => notify("Operation is pending", "pending"),
      });

      const remainingQty =
        res.remainingQty !== undefined
          ? parseFloat(res.remainingQty) || 0
          : res.message === "Order filled completely"
            ? 0
            : numQty;
      const filledQty = Math.max(0, numQty - remainingQty);

      let derivedStatus: SubmittedOrderOutcome["status"] = "Closed";
      if (res.message === "Order filled completely") {
        derivedStatus = "Filled";
      } else if (res.message === "Order accepted, but not filled completely") {
        derivedStatus =
          orderType === "limit" && timeInForce === "gtc"
            ? "PartiallyFilled"
            : "Closed";
      } else if (orderType === "limit" && timeInForce === "gtc") {
        derivedStatus = "Open";
      } else {
        derivedStatus = "Closed";
      }
      // Prefer the engine outcome; keep the fallback for older API responses.
      derivedStatus = res.orderStatus ?? derivedStatus;

      notify(res.message, "success");
      onOrderSuccess({
        id: res.orderId || `order-${Date.now()}`,
        marketId: market.id,
        symbol: market.symbol,
        type: orderType,
        timeInForce,
        side,
        price: effectivePrice,
        qty: numQty,
        filledQty,
        remainingQty,
        status: derivedStatus,
        timestamp: new Date().toLocaleTimeString(),
        initialMargin: res.initialMargin || initialMargin.toFixed(2),
        message: res.message,
      });
      return true;
    } catch (err: any) {
      notify(err?.message || "Order rejected by exchange", "error");
      return false;
    }
  };

  const tifChoices: OrderTimeInForce[] =
    orderType === "limit" ? ["gtc", "ioc", "fok"] : ["ioc", "fok"];

  return (
    <div
      data-side={side}
      className="order-form flex flex-col h-full w-full bg-[#161616] border-l border-white/10  text-xs p-3 font-sans overflow-y-auto"
    >
      {/* Side Selector */}
      <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#232323] rounded-lg mb-3 border border-white/5">
        <button
          type="button"
          onClick={() => setSide("buy")}
          data-trade-side={side === "buy" ? "buy" : undefined}
          className={`py-2 rounded-md font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
            side === "buy"
              ? "bg-trade-green text-black shadow-md"
              : "text-zinc-400 hover:text-white"
          }`}
        >
          Buy / Long
        </button>
        <button
          type="button"
          onClick={() => setSide("sell")}
          data-trade-side={side === "sell" ? "sell" : undefined}
          className={`py-2 rounded-md font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
            side === "sell"
              ? "bg-trade-red text-white shadow-md"
              : "text-zinc-400 hover:text-white"
          }`}
        >
          Sell / Short
        </button>
      </div>

      {/* Order Type & Time in Force */}
      <div className="flex items-center justify-between gap-2 mb-3 border-b border-white/5 pb-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleOrderTypeChange("limit")}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
              orderType === "limit"
                ? "bg-white/10 text-white font-semibold"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Limit
          </button>
          <button
            type="button"
            onClick={() => handleOrderTypeChange("market")}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
              orderType === "market"
                ? "bg-white/10 text-white font-semibold"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Market
          </button>
        </div>

        <div className="flex items-center gap-1">
          {tifChoices.map((tif) => (
            <button
              key={tif}
              type="button"
              onClick={() => setTimeInForce(tif)}
              className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase transition-colors cursor-pointer ${
                timeInForce === tif
                  ? "bg-white/15 text-white font-bold"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
              title={`Time in Force: ${tif.toUpperCase()}`}
            >
              {tif}
            </button>
          ))}
        </div>
      </div>

      <form
        onSubmit={(e) => e.preventDefault()}
        className="flex flex-col gap-3 flex-1"
      >
        {/* Leverage Control */}
        <div className="bg-[#1c1c1c] p-2.5 rounded-lg border border-white/5">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] text-zinc-400 flex items-center gap-1">
              <Sliders className="w-3 h-3 text-zinc-500" />
              Leverage (Max {maxLeverage}x)
            </span>
            <span className="font-mono font-bold text-white text-xs bg-white/10 px-2 py-0.5 rounded">
              {leverage}x
            </span>
          </div>

          <WakeSlider
            value={leverage}
            max={maxLeverage}
            onChange={setLeverage}
          />

          <div className="flex items-center justify-between mt-2 gap-1">
            {[1, 5, 10, 20, 50]
              .filter((lev) => lev <= maxLeverage)
              .map((lev) => (
                <button
                  key={lev}
                  type="button"
                  onClick={() => setLeverage(lev)}
                  className={`flex-1 py-0.5 rounded text-[10px] font-mono border transition-all cursor-pointer ${
                    leverage === lev
                      ? "border-white text-white font-bold bg-white/10"
                      : "border-white/5 text-zinc-400 hover:text-white"
                  }`}
                >
                  {lev}x
                </button>
              ))}
          </div>
        </div>

        {/* Limit Price */}
        {orderType === "limit" && (
          <div>
            <div className="flex items-center justify-between text-[10px] uppercase font-mono text-zinc-400 mb-1">
              <label htmlFor="order-limit-price">Order Price</label>
              {markPrice > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    priceDirtyRef.current = true;
                    setPrice(markPrice.toFixed(getPricePrecision(markPrice)));
                  }}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  Mark: ${markPrice.toFixed(getPricePrecision(markPrice))}
                </button>
              )}
            </div>
            <div className="relative">
              <AnimatedInput
                autoScale
                id="order-limit-price"
                type="number"
                step="any"
                value={price}
                onChange={(e) => {
                  priceDirtyRef.current = true;
                  setPrice(e.target.value);
                }}
                placeholder="0.00"
                className="w-full bg-[#232323] border border-white/10 focus:border-white/30 rounded-lg px-3 py-2 pr-14 text-white font-mono text-xs outline-none"
              />
              <span className="absolute right-3 top-2.5 text-zinc-400 font-mono text-[11px]">
                USDC
              </span>
            </div>
          </div>
        )}

        {/* Order Quantity */}
        <div>
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-zinc-400 mb-1">
            <label htmlFor="order-qty">Amount</label>
            <span>Avail: ${(userSession.availableMargin || 0).toFixed(2)}</span>
          </div>
          <div className="relative">
            <AnimatedInput
              autoScale
              id="order-qty"
              type="number"
              step="any"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full bg-[#232323] border border-white/10 focus:border-white/30 rounded-lg px-3 py-2 pr-14 text-white font-mono text-xs outline-none"
              placeholder="0.00"
            />
            <span className="absolute right-3 top-2.5 text-zinc-400 font-mono text-[11px]">
              {market?.baseAsset || "ASSET"}
            </span>
          </div>

          <div className="flex items-center justify-between gap-1.5 mt-1.5">
            {[25, 50, 75, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => handlePercentageClick(pct)}
                className="flex-1 py-1 rounded bg-[#232323] hover:bg-white/10 border border-white/5 text-[10px] font-mono text-zinc-300 transition-colors cursor-pointer"
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>

        <LiquidToggle
          checked={showRisk}
          onChange={setShowRisk}
          label="Show order risk"
        />
        {/* Order Risk Summary */}
        {showRisk && (
          <div className="bg-[#1c1c1c] p-2.5 rounded-lg border border-white/5 flex flex-col gap-1.5 text-[11px] font-mono text-zinc-400 mt-1">
            <div className="flex justify-between">
              <span>Order Value</span>
              <span className="text-white">${orderValue.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span>
                {oppositeQty > 0 && openLegQty === 0
                  ? "Reduce Only Margin"
                  : "Margin Required"}
              </span>
              <span className="text-white font-bold">
                {oppositeQty > 0 && openLegQty === 0
                  ? "$0.00 (Close)"
                  : `$${initialMargin.toFixed(2)}`}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Est. Liq Price</span>
              <span className="text-amber-400">
                {estLiqPrice > 0 ? `$${formatPrice(estLiqPrice)}` : "—"}
              </span>
            </div>
            <div className="flex justify-between">
              <span>
                Tier 1 Fee (
                {orderType === "limit" && timeInForce === "gtc"
                  ? "0.02%"
                  : "0.05%"}
                )
              </span>
              <span className="text-zinc-300">${estFee.toFixed(4)}</span>
            </div>
          </div>
        )}
        {/* Submit Button */}
        <div className="mt-auto pt-2">
          {userSession.token ? (
            <SlideConfirm
              key={market?.id ?? "no-market"}
              disabled={
                loading || !market || !marketDataConnected || oracleBlocked
              }
              busy={loading}
              tone={side === "buy" ? "green" : "red"}
              label={
                !market
                  ? "Select a market"
                  : !marketDataConnected
                    ? "Market feed offline"
                    : oracleBlocked
                      ? "Oracle paused"
                      : `Slide to ${side === "buy" ? "buy / long" : "sell / short"}`
              }
              onConfirm={handleSubmit}
            />
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="w-full py-3 rounded-lg font-bold text-xs bg-white text-black hover:bg-zinc-200 transition-all uppercase tracking-wider cursor-pointer"
            >
              Sign in to Trade
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
