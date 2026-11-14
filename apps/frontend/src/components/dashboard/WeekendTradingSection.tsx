import React from 'react';
import { motion } from 'framer-motion';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';

interface WeekendMarketItem {
  id: string;
  name: string;
  symbol: string;
  price: number;
  change: number;
  logoBg: string;
  logoText: string;
  accentGlow?: string;
}

const WEEKEND_ITEMS: WeekendMarketItem[] = [
  {
    id: 'MU',
    name: 'Micron Technology',
    symbol: 'MU',
    price: 767.36,
    change: -1.41,
    logoBg: 'bg-indigo-950 text-indigo-400 border border-indigo-700/40',
    logoText: 'm',
    accentGlow: 'from-rose-500/30 via-red-500/20 to-transparent',
  },
  {
    id: 'SKHY',
    name: 'SK Hynix',
    symbol: 'SKHY',
    price: 130.35,
    change: -1.10,
    logoBg: 'bg-red-950 text-red-400 border border-red-700/40',
    logoText: 'SK',
    accentGlow: 'from-rose-500/30 via-red-500/20 to-transparent',
  },
  {
    id: 'SNDK',
    name: 'Sandisk',
    symbol: 'SNDK',
    price: 865.53,
    change: -2.20,
    logoBg: 'bg-rose-950 text-rose-300 border border-rose-700/40',
    logoText: 'S',
    accentGlow: 'from-rose-500/30 via-red-500/20 to-transparent',
  },
  {
    id: 'SPCX',
    name: 'SpaceX',
    symbol: 'SPCX',
    price: 136.11,
    change: -2.16,
    logoBg: 'bg-zinc-900 text-zinc-300 border border-zinc-700/40',
    logoText: 'X',
    accentGlow: 'from-rose-500/30 via-red-500/20 to-transparent',
  },
];

interface WeekendTradingSectionProps {
  onSelectMarket: (symbol: string) => void;
}

export const WeekendTradingSection: React.FC<WeekendTradingSectionProps> = ({ onSelectMarket }) => {
  return (
    <section className="flex flex-col gap-3 select-none">
      <div className="flex items-center justify-between">
        <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">Weekend Trading</h2>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {WEEKEND_ITEMS.map((item) => {
          const isPos = item.change >= 0;
          return (
            <motion.div
              key={item.id}
              whileHover={{ y: -3, scale: 1.01 }}
              transition={{ duration: 0.2 }}
              onClick={() => onSelectMarket(item.symbol)}
              className="relative overflow-hidden rounded-2xl bg-[#121318] border border-white/10 p-4 flex flex-col justify-between cursor-pointer group hover:border-white/20 transition-all shadow-lg"
            >
              {/* Top row: Logo + Name & Symbol */}
              <div className="flex items-center gap-2.5 mb-3">
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${item.logoBg}`}
                >
                  {item.logoText}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate group-hover:text-red-400 transition-colors">
                    {item.name}
                  </div>
                  <div className="text-[10px] text-[#8e8e8e] font-medium">{item.symbol}</div>
                </div>
              </div>

              {/* Price & Change */}
              <div className="flex flex-col gap-1">
                <div className="text-base sm:text-lg font-bold text-white tabular-nums tracking-tight">
                  ${item.price.toFixed(2)}
                </div>
                <div
                  className={`flex items-center gap-1 text-xs font-medium tabular-nums ${
                    isPos ? 'text-[#00c087]' : 'text-[#f6465d]'
                  }`}
                >
                  {isPos ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                  <span>
                    {isPos ? `+${item.change.toFixed(2)}%` : `${item.change.toFixed(2)}%`}
                  </span>
                </div>
              </div>

              {/* Glowing bottom accent line */}
              <div
                className={`absolute bottom-0 left-0 right-0 h-[2px] bg-gradient-to-r ${
                  isPos
                    ? 'from-emerald-500/40 via-teal-400/30 to-transparent'
                    : 'from-rose-500/50 via-red-500/30 to-transparent'
                }`}
              />
            </motion.div>
          );
        })}
      </div>
    </section>
  );
};
