import React from 'react';
import { Clock, ArrowRight } from 'lucide-react';
import { ComparativeHeroChart } from './ComparativeHeroChart';

interface HeroTickerItem {
  symbol: string;
  price: string;
  change: string;
  isPositive: boolean;
}

const TICKER_ITEMS: HeroTickerItem[] = [
  { symbol: 'ACWI', price: '$157.20', change: '-0.27%', isPositive: false },
  { symbol: 'Gold', price: '$355.50', change: '+0.23%', isPositive: true },
  { symbol: 'Oil', price: '$145.84', change: '-0.07%', isPositive: false },
  { symbol: 'ETH', price: '$1,907.03', change: '-1.62%', isPositive: false },
  { symbol: 'SOL', price: '$75.63', change: '-5.27%', isPositive: false },
];

export const HeroMarketCard: React.FC = () => {
  return (
    <div className="rounded-3xl bg-[#121318] border border-white/10 p-5 sm:p-6 shadow-xl relative overflow-hidden select-none">
      {/* Upper Grid: Left Story + Right Comparative Graph */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* Left Story Column */}
        <div className="lg:col-span-5 flex flex-col justify-between h-full space-y-4">
          <div>
            {/* Date + Weekend badge */}
            <div className="flex items-center gap-2 mb-3">
              <span className="text-xs text-[#8e8e8e] font-medium">Saturday, November 14</span>
              <span className="text-[#8e8e8e]">·</span>
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/30 text-purple-400 text-[11px] font-semibold">
                <Clock className="w-3 h-3" />
                <span>Weekend Market</span>
              </div>
            </div>

            {/* Headline */}
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight leading-snug">
              Chip stocks slide on Nvidia turmoil while Fed rate-hike fears persist
            </h1>

            {/* Summary */}
            <p className="mt-2.5 text-xs sm:text-sm text-[#8e8e8e] leading-relaxed">
              US tech shares fell Friday as fallout from Jensen Huang&apos;s resignation as Nvidia chief
              executive spread across chipmakers. Hot wholesale inflation and Fed warnings kept
              rate-hike fears alive.
            </p>
          </div>

          {/* Link */}
          <div className="pt-2">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/90 hover:text-white transition-colors group"
            >
              <span>Read the full summary</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
        </div>

        {/* Right Chart Column */}
        <div className="lg:col-span-7 w-full h-[210px] flex flex-col justify-center">
          <ComparativeHeroChart />
        </div>
      </div>

      {/* Bottom Ticker Strip */}
      <div className="mt-6 pt-4 border-t border-white/5 flex flex-wrap items-center justify-between gap-y-2 gap-x-4 text-xs font-medium">
        {TICKER_ITEMS.map((item, idx) => (
          <div key={item.symbol} className="flex items-center gap-2">
            <span className="text-zinc-400 font-semibold">{item.symbol}</span>
            <span className="text-white tabular-nums">{item.price}</span>
            <span
              className={`tabular-nums font-semibold ${
                item.isPositive ? 'text-[#00c087]' : 'text-[#f6465d]'
              }`}
            >
              {item.change}
            </span>
            {idx < TICKER_ITEMS.length - 1 && (
              <span className="hidden sm:inline-block text-white/10 ml-3">|</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
