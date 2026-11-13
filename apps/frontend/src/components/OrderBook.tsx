import React, { useState } from 'react';
import { OrderbookSnapshot, Trade } from '../types/exchange';
import { ArrowUp, ArrowDown, Activity } from 'lucide-react';

interface OrderBookProps {
  orderbook: OrderbookSnapshot | null;
  trades: Trade[];
  onSelectPrice: (price: number) => void;
}

export const OrderBook: React.FC<OrderBookProps> = ({
  orderbook,
  trades,
  onSelectPrice,
}) => {
  const [activeTab, setActiveTab] = useState<'book' | 'trades'>('book');

  const asks = orderbook?.asks || [];
  const bids = orderbook?.bids || [];
  const displayAsks = [...asks].slice(0, 11).reverse();
  const displayBids = bids.slice(0, 11);

  return (
    <div className="flex flex-col h-full w-full bg-[#10121a] border-l border-white/10 select-none text-xs">
      {/* Tabs */}
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 bg-[#141622]">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setActiveTab('book')}
            className={`px-2.5 py-1 rounded text-xs font-medium transition-all ${
              activeTab === 'book'
                ? 'bg-white/10 text-white font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Order Book
          </button>
          <button
            onClick={() => setActiveTab('trades')}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1 transition-all ${
              activeTab === 'trades'
                ? 'bg-white/10 text-white font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Activity className="w-3 h-3" />
            Trades
          </button>
        </div>

        <span className="text-[10px] text-zinc-500 font-mono">0.01</span>
      </div>

      {activeTab === 'book' ? (
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden font-mono">
          {/* Header Row */}
          <div className="grid grid-cols-3 px-3 py-1.5 text-[10px] text-zinc-400 font-sans uppercase border-b border-white/5">
            <div>Price (USDC)</div>
            <div className="text-right">Size</div>
            <div className="text-right">Total</div>
          </div>

          {/* Asks (Sells / Red) */}
          <div className="flex-1 flex flex-col justify-end overflow-hidden py-1">
            {displayAsks.map((ask, idx) => (
              <div
                key={`ask-${idx}`}
                onClick={() => onSelectPrice(ask.price)}
                className="relative grid grid-cols-3 px-3 py-0.5 text-[11px] cursor-pointer hover:bg-white/5 transition-colors group"
              >
                {/* Red Depth Fill */}
                <div
                  className="absolute top-0 right-0 bottom-0 bg-red-500/10 pointer-events-none transition-all duration-200"
                  style={{ width: `${Math.min(100, ask.depthPercent)}%` }}
                />
                <span className="text-trade-red font-semibold z-10">
                  {ask.price.toFixed(2)}
                </span>
                <span className="text-right text-zinc-300 z-10">
                  {ask.size.toFixed(2)}
                </span>
                <span className="text-right text-zinc-500 z-10">
                  {ask.total.toFixed(2)}
                </span>
              </div>
            ))}
          </div>

          {/* Spread / Mid-Market Price Bar */}
          <div className="px-3 py-1.5 bg-[#151824] border-y border-white/5 flex items-center justify-between text-xs my-0.5">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-sm text-white">
                ${orderbook?.markPrice?.toFixed(2) || '0.00'}
              </span>
              <ArrowUp className="w-3.5 h-3.5 text-trade-green" />
            </div>
            <div className="text-[10px] text-zinc-400">
              Spread: <span className="text-zinc-300 font-mono">${orderbook?.spread.toFixed(2) || '0.00'}</span> ({orderbook?.spreadPercent.toFixed(3) || '0.000'}%)
            </div>
          </div>

          {/* Bids (Buys / Green) */}
          <div className="flex-1 overflow-hidden py-1">
            {displayBids.map((bid, idx) => (
              <div
                key={`bid-${idx}`}
                onClick={() => onSelectPrice(bid.price)}
                className="relative grid grid-cols-3 px-3 py-0.5 text-[11px] cursor-pointer hover:bg-white/5 transition-colors group"
              >
                {/* Green Depth Fill */}
                <div
                  className="absolute top-0 right-0 bottom-0 bg-emerald-500/10 pointer-events-none transition-all duration-200"
                  style={{ width: `${Math.min(100, bid.depthPercent)}%` }}
                />
                <span className="text-trade-green font-semibold z-10">
                  {bid.price.toFixed(2)}
                </span>
                <span className="text-right text-zinc-300 z-10">
                  {bid.size.toFixed(2)}
                </span>
                <span className="text-right text-zinc-500 z-10">
                  {bid.total.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* Recent Trades Stream */
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden font-mono">
          <div className="grid grid-cols-3 px-3 py-1.5 text-[10px] text-zinc-400 font-sans uppercase border-b border-white/5">
            <div>Price</div>
            <div className="text-right">Size</div>
            <div className="text-right">Time</div>
          </div>
          <div className="flex-1 overflow-y-auto py-1 divide-y divide-white/[0.02]">
            {trades.map((t) => (
              <div
                key={t.id}
                className="grid grid-cols-3 px-3 py-1 text-[11px] hover:bg-white/5"
              >
                <span
                  className={`font-semibold ${
                    t.side === 'buy' ? 'text-trade-green' : 'text-trade-red'
                  }`}
                >
                  {t.price.toFixed(2)}
                </span>
                <span className="text-right text-zinc-300">
                  {t.size.toFixed(2)}
                </span>
                <span className="text-right text-zinc-500 text-[10px]">
                  {t.time}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
