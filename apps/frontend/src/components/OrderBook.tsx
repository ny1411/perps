import React, { useState } from 'react';
import {
  formatPrice,
  formatSize,
  type MarketInfo,
  type OrderbookSnapshot,
  type Trade,
} from '../types/exchange';
import { Activity, AlertTriangle, Radio } from 'lucide-react';

interface OrderBookProps {
  orderbook: OrderbookSnapshot | null;
  trades: Trade[];
  market: MarketInfo | null;
  isWsConnected: boolean;
  onSelectPrice: (price: number) => void;
}

export const OrderBook: React.FC<OrderBookProps> = ({
  orderbook,
  trades,
  market,
  isWsConnected,
  onSelectPrice,
}) => {
  const [activeTab, setActiveTab] = useState<'book' | 'trades'>('book');

  const asks = orderbook?.asks || [];
  const bids = orderbook?.bids || [];
  const displayAsks = [...asks].slice(0, 12).reverse();
  const displayBids = bids.slice(0, 12);

  const liveMark =
    orderbook?.markPrice ??
    (market && market.markPrice > 0 ? market.markPrice : null);
  const oraclePaused = orderbook?.isOracleHealthy === false;

  return (
    <div className="flex flex-col h-full w-full bg-[#10121a] border-l border-white/10 select-none text-xs">
      {/* Tabs */}
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 bg-[#141622]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('book')}
            className={`px-2.5 py-1 rounded text-xs font-medium transition-all cursor-pointer ${
              activeTab === 'book'
                ? 'bg-white/10 text-white font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Order Book
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('trades')}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1 transition-all cursor-pointer ${
              activeTab === 'trades'
                ? 'bg-white/10 text-white font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Activity className="w-3 h-3" />
            Trades
          </button>
        </div>

        <span className="text-[10px] text-zinc-500 font-mono">
          {market?.symbol || '—'}
        </span>
      </div>

      {!isWsConnected && (
        <div className="px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/20 text-amber-300 text-[10px] flex items-center gap-1.5 font-mono">
          <Radio className="w-3 h-3 flex-shrink-0" />
          <span>Reconnecting to live orderbook stream...</span>
        </div>
      )}

      {isWsConnected && oraclePaused && (
        <div className="px-3 py-1.5 bg-red-500/10 border-b border-red-500/20 text-red-300 text-[10px] flex items-center gap-1.5 font-mono">
          <AlertTriangle className="w-3 h-3 flex-shrink-0" />
          <span>Oracle feed unhealthy — matching frozen</span>
        </div>
      )}

      {activeTab === 'book' ? (
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden font-mono">
          <div className="grid grid-cols-3 px-3 py-1.5 text-[10px] text-zinc-400 font-sans uppercase border-b border-white/5">
            <div>Price (USDC)</div>
            <div className="text-right">Size</div>
            <div className="text-right">Total</div>
          </div>

          {/* Asks */}
          <div className="flex-1 flex flex-col justify-end overflow-hidden py-1">
            {displayAsks.length === 0 ? (
              <div className="px-3 py-3 text-center text-[11px] text-zinc-500 font-sans">
                No resting asks
              </div>
            ) : (
              displayAsks.map((ask, idx) => (
                <div
                  key={`ask-${ask.price}-${idx}`}
                  onClick={() => onSelectPrice(ask.price)}
                  className="relative grid grid-cols-3 px-3 py-0.5 text-[11px] cursor-pointer hover:bg-white/5 transition-colors"
                >
                  <div
                    className="absolute top-0 right-0 bottom-0 bg-red-500/10 pointer-events-none transition-all duration-200"
                    style={{ width: `${Math.min(100, ask.depthPercent)}%` }}
                  />
                  <span className="text-trade-red font-semibold z-10">
                    {formatPrice(ask.price)}
                  </span>
                  <span className="text-right text-zinc-300 z-10">
                    {formatSize(ask.size)}
                  </span>
                  <span className="text-right text-zinc-500 z-10">
                    {formatSize(ask.total)}
                  </span>
                </div>
              ))
            )}
          </div>

          {/* Mark & Spread Bar */}
          <div className="px-3 py-1.5 bg-[#151824] border-y border-white/5 flex items-center justify-between text-xs my-0.5">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-sm text-white">
                {liveMark !== null ? `$${formatPrice(liveMark)}` : '—'}
              </span>
            </div>
            <div className="text-[10px] text-zinc-400">
              Spread:{' '}
              <span className="text-zinc-300 font-mono">
                {orderbook && asks.length > 0 && bids.length > 0
                  ? `$${formatPrice(orderbook.spread)} (${orderbook.spreadPercent.toFixed(3)}%)`
                  : '—'}
              </span>
            </div>
          </div>

          {/* Bids */}
          <div className="flex-1 overflow-hidden py-1">
            {displayBids.length === 0 ? (
              <div className="px-3 py-3 text-center text-[11px] text-zinc-500 font-sans">
                No resting bids
              </div>
            ) : (
              displayBids.map((bid, idx) => (
                <div
                  key={`bid-${bid.price}-${idx}`}
                  onClick={() => onSelectPrice(bid.price)}
                  className="relative grid grid-cols-3 px-3 py-0.5 text-[11px] cursor-pointer hover:bg-white/5 transition-colors"
                >
                  <div
                    className="absolute top-0 right-0 bottom-0 bg-emerald-500/10 pointer-events-none transition-all duration-200"
                    style={{ width: `${Math.min(100, bid.depthPercent)}%` }}
                  />
                  <span className="text-trade-green font-semibold z-10">
                    {formatPrice(bid.price)}
                  </span>
                  <span className="text-right text-zinc-300 z-10">
                    {formatSize(bid.size)}
                  </span>
                  <span className="text-right text-zinc-500 z-10">
                    {formatSize(bid.total)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden font-mono">
          <div className="grid grid-cols-3 px-3 py-1.5 text-[10px] text-zinc-400 font-sans uppercase border-b border-white/5">
            <div>Price</div>
            <div className="text-right">Size</div>
            <div className="text-right">Time</div>
          </div>
          <div className="flex-1 overflow-y-auto py-1 divide-y divide-white/[0.02]">
            {trades.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-zinc-500 font-sans">
                No live trades observed yet.
              </div>
            ) : (
              trades.map((t) => (
                <div
                  key={t.id}
                  onClick={() => onSelectPrice(t.price)}
                  className="grid grid-cols-3 px-3 py-1 text-[11px] hover:bg-white/5 cursor-pointer"
                >
                  <span
                    className={`font-semibold ${
                      t.side === 'buy' ? 'text-trade-green' : 'text-trade-red'
                    }`}
                  >
                    {formatPrice(t.price)}
                  </span>
                  <span className="text-right text-zinc-300">{formatSize(t.size)}</span>
                  <span className="text-right text-zinc-500 text-[10px]">{t.time}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
