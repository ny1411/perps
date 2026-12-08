import React, { useEffect, useRef, useState } from 'react';
import {
  computeHyperliquidRisk,
  formatPrice,
  type MarketInfo,
  type OrderTimeInForce,
  type Position,
  type UserSession,
} from '../types/exchange';
import { apiCreateOrder } from '../services/api';
import { AlertCircle, CheckCircle2, Sliders } from 'lucide-react';

export interface SubmittedOrderOutcome {
  id: string;
  marketId: string;
  symbol: string;
  type: 'limit' | 'market';
  timeInForce: OrderTimeInForce;
  side: 'buy' | 'sell';
  price: number;
  qty: number;
  filledQty: number;
  remainingQty: number;
  status: 'Open' | 'PartiallyFilled' | 'Filled' | 'Closed';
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
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [orderType, setOrderType] = useState<'limit' | 'market'>('limit');
  const [timeInForce, setTimeInForce] = useState<OrderTimeInForce>('gtc');
  const [leverage, setLeverage] = useState<number>(10);
  const [price, setPrice] = useState<string>('');
  const [qty, setQty] = useState<string>('1');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'pending'; message: string } | null>(
    null
  );

  const priceDirtyRef = useRef(false);
  const maxLeverage = market?.maxLeverage || 50;
  const markPrice = market?.markPrice ?? 0;

  useEffect(() => {
    setLeverage((current) => Math.min(Math.max(1, current), maxLeverage));
  }, [market?.id, maxLeverage]);

  useEffect(() => {
    priceDirtyRef.current = false;
    setPrice(markPrice > 0 ? String(markPrice) : '');
    setFeedback(null);
  }, [market?.id]);

  // Populate limit price once live markPrice arrives if user hasn't typed a custom price
  useEffect(() => {
    if (!priceDirtyRef.current && markPrice > 0 && !price) {
      setPrice(String(markPrice));
    }
  }, [markPrice, price]);

  // Sync price when clicked in orderbook
  useEffect(() => {
    if (selectedPrice !== null && selectedPrice > 0) {
      priceDirtyRef.current = true;
      setPrice(String(selectedPrice));
      setOrderType('limit');
    }
  }, [selectedPrice]);

  const handleOrderTypeChange = (nextType: 'limit' | 'market') => {
    setOrderType(nextType);
    setTimeInForce((prev) => {
      if (nextType === 'market') {
        return prev === 'fok' ? 'fok' : 'ioc';
      }
      return prev;
    });
  };

  const parsedLimitPrice = parseFloat(price);
  const effectivePrice =
    orderType === 'market'
      ? markPrice
      : Number.isFinite(parsedLimitPrice) && parsedLimitPrice > 0
      ? parsedLimitPrice
      : markPrice;
  const numQty = parseFloat(qty) || 0;
  const orderValue = effectivePrice > 0 && numQty > 0 ? effectivePrice * numQty : 0;

  // Estimate close vs open portion against existing opposite-side position
  const oppositeQty =
    openPosition &&
    ((side === 'buy' && openPosition.side === 'short') ||
      (side === 'sell' && openPosition.side === 'long'))
      ? openPosition.size
      : 0;
  const openLegQty = Math.max(0, numQty - oppositeQty);
  const openNotional = effectivePrice > 0 ? effectivePrice * openLegQty : 0;
  const initialMargin = leverage > 0 ? openNotional / leverage : openNotional;

  const estFeeRate =
    orderType === 'limit' && timeInForce === 'gtc'
      ? TIER1_MAKER_FEE_RATE
      : TIER1_TAKER_FEE_RATE;
  const estFee = orderValue * estFeeRate;
  const requiredUpfront =
    openLegQty > 0 ? initialMargin + openNotional * TIER1_TAKER_FEE_RATE : 0;

  const estLiqPrice =
    effectivePrice > 0 && numQty > 0
      ? computeHyperliquidRisk({
          side: side === 'buy' ? 'long' : 'short',
          qty: numQty,
          entryPrice: effectivePrice,
          isolatedMargin: (effectivePrice * numQty) / leverage,
          markPrice: effectivePrice,
          maxLeverage,
        }).liquidationPrice
      : 0;

  const oracleBlocked = isOracleHealthy === false || (market !== null && markPrice <= 0);

  const handlePercentageClick = (pct: number) => {
    setFeedback(null);
    if (!userSession.balance || userSession.balance <= 0) {
      onOpenDeposit();
      return;
    }
    if (effectivePrice <= 0) {
      setFeedback({
        type: 'error',
        message: 'Enter a limit price or wait for live mark price before sizing by %.',
      });
      return;
    }
    const availableForMargin = userSession.availableMargin;
    if (availableForMargin <= 0) {
      setFeedback({ type: 'error', message: 'No available margin to size an opening order.' });
      return;
    }
    const maxMargin = availableForMargin * (pct / 100);
    // Reserve room for fee as well as initial margin
    const unitCost = effectivePrice / leverage + effectivePrice * TIER1_TAKER_FEE_RATE;
    const calculatedQty = unitCost > 0 ? maxMargin / unitCost : 0;
    setQty(calculatedQty > 0 ? calculatedQty.toFixed(4).replace(/\.?0+$/, '') : '0');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!market) {
      setFeedback({ type: 'error', message: 'Select an active market first.' });
      return;
    }

    if (!userSession.token) {
      onOpenAuth();
      return;
    }

    if (!marketDataConnected) {
      setFeedback({ type: 'error', message: 'Live WebSocket is disconnected. Orders disabled.' });
      return;
    }

    if (oracleBlocked) {
      setFeedback({
        type: 'error',
        message: 'Engine orders are paused while market oracle feed is unavailable or stale.',
      });
      return;
    }

    if (!/^\d+(\.\d+)?$/.test(qty.trim()) || numQty <= 0) {
      setFeedback({ type: 'error', message: 'Enter a valid positive order quantity.' });
      return;
    }

    if (
      orderType === 'limit' &&
      (!/^\d+(\.\d+)?$/.test(price.trim()) || !Number.isFinite(parsedLimitPrice) || parsedLimitPrice <= 0)
    ) {
      setFeedback({ type: 'error', message: 'Enter a valid positive limit price.' });
      return;
    }

    if (openLegQty > 0 && requiredUpfront > userSession.availableMargin) {
      setFeedback({
        type: 'error',
        message: 'Insufficient available margin for opening size + fee reserve.',
      });
      return;
    }

    setLoading(true);

    try {
      const res = await apiCreateOrder(userSession.token, {
        marketId: market.id,
        orderType,
        side,
        qty: qty.trim(),
        leverage: leverage.toString(),
        time_in_force: timeInForce,
        price: orderType === 'limit' ? price.trim() : undefined,
      }, () => setFeedback({ type: 'pending', message: 'Operation is pending' }));

      const remainingQty =
        res.remainingQty !== undefined
          ? parseFloat(res.remainingQty) || 0
          : res.message === 'Order filled completely'
          ? 0
          : numQty;
      const filledQty = Math.max(0, numQty - remainingQty);

      let derivedStatus: SubmittedOrderOutcome['status'] = 'Closed';
      if (res.message === 'Order filled completely') {
        derivedStatus = 'Filled';
      } else if (res.message === 'Order accepted, but not filled completely') {
        derivedStatus = orderType === 'limit' && timeInForce === 'gtc' ? 'PartiallyFilled' : 'Closed';
      } else if (orderType === 'limit' && timeInForce === 'gtc') {
        derivedStatus = 'Open';
      } else {
        derivedStatus = 'Closed';
      }

      setFeedback({
        type: 'success',
        message: `${res.message}${res.orderId ? ` (${res.orderId.slice(0, 14)})` : ''}`,
      });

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
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Order rejected by exchange',
      });
    } finally {
      setLoading(false);
    }
  };

  const tifChoices: OrderTimeInForce[] =
    orderType === 'limit' ? ['gtc', 'ioc', 'fok'] : ['ioc', 'fok'];

  return (
    <div className="flex flex-col h-full w-full bg-[#10121a] border-l border-white/10 select-none text-xs p-3 font-sans overflow-y-auto">
      {/* Side Selector */}
      <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#151722] rounded-lg mb-3 border border-white/5">
        <button
          type="button"
          onClick={() => setSide('buy')}
          className={`py-2 rounded-md font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
            side === 'buy'
              ? 'bg-trade-green text-black shadow-md'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          Buy / Long
        </button>
        <button
          type="button"
          onClick={() => setSide('sell')}
          className={`py-2 rounded-md font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
            side === 'sell'
              ? 'bg-trade-red text-white shadow-md'
              : 'text-zinc-400 hover:text-white'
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
            onClick={() => handleOrderTypeChange('limit')}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
              orderType === 'limit'
                ? 'bg-white/10 text-white font-semibold'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Limit
          </button>
          <button
            type="button"
            onClick={() => handleOrderTypeChange('market')}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
              orderType === 'market'
                ? 'bg-white/10 text-white font-semibold'
                : 'text-zinc-400 hover:text-white'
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
                  ? 'bg-white/15 text-white font-bold'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
              title={`Time in Force: ${tif.toUpperCase()}`}
            >
              {tif}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3 flex-1">
        {/* Leverage Control */}
        <div className="bg-[#141622] p-2.5 rounded-lg border border-white/5">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] text-zinc-400 flex items-center gap-1">
              <Sliders className="w-3 h-3 text-zinc-500" />
              Leverage (Max {maxLeverage}x)
            </span>
            <span className="font-mono font-bold text-white text-xs bg-white/10 px-2 py-0.5 rounded">
              {leverage}x
            </span>
          </div>

          <input
            type="range"
            min="1"
            max={maxLeverage}
            value={leverage}
            onChange={(e) => setLeverage(parseInt(e.target.value, 10))}
            className="w-full accent-white h-1.5 bg-zinc-700 rounded-lg cursor-pointer"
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
                      ? 'border-white text-white font-bold bg-white/10'
                      : 'border-white/5 text-zinc-400 hover:text-white'
                  }`}
                >
                  {lev}x
                </button>
              ))}
          </div>
        </div>

        {/* Limit Price */}
        {orderType === 'limit' && (
          <div>
            <div className="flex items-center justify-between text-[10px] uppercase font-mono text-zinc-400 mb-1">
              <label htmlFor="order-limit-price">Order Price</label>
              {markPrice > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    priceDirtyRef.current = true;
                    setPrice(String(markPrice));
                  }}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  Mark: ${formatPrice(markPrice)}
                </button>
              )}
            </div>
            <div className="relative">
              <input
                id="order-limit-price"
                type="number"
                step="any"
                value={price}
                onChange={(e) => {
                  priceDirtyRef.current = true;
                  setPrice(e.target.value);
                }}
                placeholder="0.00"
                className="w-full bg-[#151722] border border-white/10 focus:border-white/30 rounded-lg px-3 py-2 pr-14 text-white font-mono text-xs outline-none"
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
            <input
              id="order-qty"
              type="number"
              step="any"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full bg-[#151722] border border-white/10 focus:border-white/30 rounded-lg px-3 py-2 pr-14 text-white font-mono text-xs outline-none"
              placeholder="0.00"
            />
            <span className="absolute right-3 top-2.5 text-zinc-400 font-mono text-[11px]">
              {market?.baseAsset || 'ASSET'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-1.5 mt-1.5">
            {[25, 50, 75, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => handlePercentageClick(pct)}
                className="flex-1 py-1 rounded bg-[#151722] hover:bg-white/10 border border-white/5 text-[10px] font-mono text-zinc-300 transition-colors cursor-pointer"
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>

        {/* Order Risk Summary */}
        <div className="bg-[#141622] p-2.5 rounded-lg border border-white/5 flex flex-col gap-1.5 text-[11px] font-mono text-zinc-400 mt-1">
          <div className="flex justify-between">
            <span>Order Value</span>
            <span className="text-white">${orderValue.toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span>{oppositeQty > 0 && openLegQty === 0 ? 'Reduce Only Margin' : 'Margin Required'}</span>
            <span className="text-white font-bold">
              {oppositeQty > 0 && openLegQty === 0 ? '$0.00 (Close)' : `$${initialMargin.toFixed(2)}`}
            </span>
          </div>
          <div className="flex justify-between">
            <span>Est. Liq Price</span>
            <span className="text-amber-400">
              {estLiqPrice > 0 ? `$${formatPrice(estLiqPrice)}` : '—'}
            </span>
          </div>
          <div className="flex justify-between">
            <span>
              Tier 1 Fee ({orderType === 'limit' && timeInForce === 'gtc' ? '0.02%' : '0.05%'})
            </span>
            <span className="text-zinc-300">${estFee.toFixed(4)}</span>
          </div>
        </div>

        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`p-2 rounded-lg text-xs flex items-start gap-1.5 ${
              feedback.type === 'pending'
                ? 'bg-white/5 text-zinc-300 border border-white/10'
                : feedback.type === 'success'
                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                : 'bg-red-500/10 text-red-400 border border-red-500/20'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            )}
            <span className="break-words">{feedback.message}</span>
          </div>
        )}

        {/* Submit Button */}
        <div className="mt-auto pt-2">
          {userSession.token ? (
            <button
              type="submit"
              disabled={loading || !market || !marketDataConnected || oracleBlocked}
              className={`w-full py-3 rounded-lg font-bold text-xs uppercase tracking-wider transition-all shadow-lg flex items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
                side === 'buy'
                  ? 'bg-trade-green hover:bg-emerald-400 text-black'
                  : 'bg-trade-red hover:bg-rose-600 text-white'
              }`}
            >
              {loading ? (
                <span>{feedback?.type === 'pending' ? 'Operation is pending' : 'Executing...'}</span>
              ) : !market ? (
                <span>No Market Selected</span>
              ) : !marketDataConnected ? (
                <span>WS Offline</span>
              ) : oracleBlocked ? (
                <span>Oracle Paused / Engine Frozen</span>
              ) : (
                <span>
                  {side === 'buy' ? 'Place Buy / Long' : 'Place Sell / Short'} ({timeInForce.toUpperCase()})
                </span>
              )}
            </button>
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
