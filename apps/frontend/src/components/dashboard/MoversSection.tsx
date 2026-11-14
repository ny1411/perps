import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowUpRight, ArrowDownRight, ChevronRight } from 'lucide-react';
import { AreaSparkline } from './AreaSparkline';

interface MoverItem {
  id: string;
  name: string;
  symbol: string;
  price: string;
  change: number;
  sparkline: number[];
  logoBg: string;
  logoText: string;
}

const GAINERS: MoverItem[] = [
  {
    id: 'BERA-PERP',
    name: 'Berachain',
    symbol: 'BERA-PERP',
    price: '$0.10701',
    change: 2.98,
    sparkline: [0.098, 0.099, 0.102, 0.101, 0.104, 0.103, 0.106, 0.107],
    logoBg: 'bg-amber-950 text-amber-400 border border-amber-700/40',
    logoText: '🐻',
  },
  {
    id: 'BILL-PERP',
    name: 'Billions Network',
    symbol: 'BILL-PERP',
    price: '$0.00446',
    change: 2.05,
    sparkline: [0.0042, 0.00425, 0.0043, 0.00428, 0.00438, 0.00442, 0.00446],
    logoBg: 'bg-blue-950 text-blue-400 border border-blue-700/40',
    logoText: 'B',
  },
  {
    id: 'PENDLE-PERP',
    name: 'Pendle',
    symbol: 'PENDLE-PERP',
    price: '$1.51',
    change: 1.34,
    sparkline: [1.44, 1.46, 1.45, 1.48, 1.47, 1.49, 1.51],
    logoBg: 'bg-cyan-950 text-cyan-400 border border-cyan-700/40',
    logoText: 'P',
  },
  {
    id: 'KMNO-PERP',
    name: 'Kamino',
    symbol: 'KMNO-PERP',
    price: '$0.030344',
    change: 0.43,
    sparkline: [0.0298, 0.0299, 0.0301, 0.0300, 0.0302, 0.03034],
    logoBg: 'bg-emerald-950 text-emerald-400 border border-emerald-700/40',
    logoText: 'K',
  },
  {
    id: 'SOL-PERP',
    name: 'Solana',
    symbol: 'SOL-PERP',
    price: '$182.45',
    change: 4.82,
    sparkline: [173.8, 175.2, 178.4, 176.9, 180.2, 181.5, 182.45],
    logoBg: 'bg-purple-950 text-purple-400 border border-purple-700/40',
    logoText: 'S',
  },
];

const LOSERS: MoverItem[] = [
  {
    id: 'SNDK-PERP',
    name: 'Sandisk',
    symbol: 'SNDK-PERP',
    price: '$865.53',
    change: -2.20,
    sparkline: [885.0, 882.0, 878.5, 874.0, 870.0, 868.2, 865.53],
    logoBg: 'bg-rose-950 text-rose-300 border border-rose-700/40',
    logoText: 'S',
  },
  {
    id: 'SPCX-PERP',
    name: 'SpaceX',
    symbol: 'SPCX-PERP',
    price: '$136.11',
    change: -2.16,
    sparkline: [139.5, 138.8, 138.0, 137.2, 136.8, 136.11],
    logoBg: 'bg-zinc-900 text-zinc-300 border border-zinc-700/40',
    logoText: 'X',
  },
  {
    id: 'MU-PERP',
    name: 'Micron Technology',
    symbol: 'MU-PERP',
    price: '$767.36',
    change: -1.41,
    sparkline: [778.0, 775.2, 774.0, 771.5, 769.0, 767.36],
    logoBg: 'bg-indigo-950 text-indigo-400 border border-indigo-700/40',
    logoText: 'm',
  },
  {
    id: 'ETH-PERP',
    name: 'Ethereum',
    symbol: 'ETH-PERP',
    price: '$3,320.50',
    change: -1.24,
    sparkline: [3380.0, 3365.0, 3350.0, 3342.0, 3330.0, 3320.5],
    logoBg: 'bg-slate-900 text-slate-300 border border-slate-700/40',
    logoText: 'Ξ',
  },
  {
    id: 'SKHY-PERP',
    name: 'SK Hynix',
    symbol: 'SKHY-PERP',
    price: '$130.35',
    change: -1.10,
    sparkline: [132.5, 131.8, 131.4, 131.0, 130.8, 130.35],
    logoBg: 'bg-red-950 text-red-400 border border-red-700/40',
    logoText: 'SK',
  },
];

interface MoversSectionProps {
  onSelectMarket: (symbol: string) => void;
}

export const MoversSection: React.FC<MoversSectionProps> = ({ onSelectMarket }) => {
  const [tab, setTab] = useState<'gainers' | 'losers'>('gainers');
  const items = tab === 'gainers' ? GAINERS : LOSERS;

  return (
    <section className="flex flex-col gap-3 select-none">
      {/* Header with Title & Gainers/Losers Toggle */}
      <div className="flex items-center justify-between">
        <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">Movers</h2>

        <div className="flex items-center bg-[#16171d] rounded-full p-0.5 border border-white/10 text-xs">
          <button
            type="button"
            onClick={() => setTab('gainers')}
            className={`px-3 py-1 rounded-full font-medium transition-all ${
              tab === 'gainers' ? 'bg-[#28282a] text-white shadow-sm' : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            Gainers
          </button>
          <button
            type="button"
            onClick={() => setTab('losers')}
            className={`px-3 py-1 rounded-full font-medium transition-all ${
              tab === 'losers' ? 'bg-[#28282a] text-white shadow-sm' : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            Losers
          </button>
        </div>
      </div>

      {/* Cards Row */}
      <div className="relative">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
          <AnimatePresence mode="wait">
            {items.map((item) => {
              const isPos = item.change >= 0;
              return (
                <motion.div
                  key={item.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  whileHover={{ y: -3, scale: 1.01 }}
                  transition={{ duration: 0.2 }}
                  onClick={() => onSelectMarket(item.symbol)}
                  className="rounded-2xl bg-[#121318] border border-white/10 p-3.5 flex flex-col justify-between cursor-pointer group hover:border-white/20 transition-all shadow-md overflow-hidden"
                >
                  {/* Top info */}
                  <div className="flex items-center gap-2 mb-2">
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold ${item.logoBg}`}
                    >
                      {item.logoText}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate group-hover:text-red-400 transition-colors">
                        {item.name}
                      </div>
                      <div className="text-[10px] text-[#8e8e8e] truncate">{item.symbol}</div>
                    </div>
                  </div>

                  {/* Price & Change */}
                  <div className="flex flex-col mb-2">
                    <div className="text-sm font-bold text-white tabular-nums tracking-tight">
                      {item.price}
                    </div>
                    <div
                      className={`flex items-center gap-0.5 text-xs font-semibold tabular-nums ${
                        isPos ? 'text-[#00c087]' : 'text-[#f6465d]'
                      }`}
                    >
                      {isPos ? (
                        <ArrowUpRight className="w-3 h-3" />
                      ) : (
                        <ArrowDownRight className="w-3 h-3" />
                      )}
                      <span>{isPos ? `+${item.change}%` : `${item.change}%`}</span>
                    </div>
                  </div>

                  {/* Mini Sparkline Chart */}
                  <div className="w-full flex justify-center -mb-1">
                    <AreaSparkline
                      data={item.sparkline}
                      isPositive={isPos}
                      width={130}
                      height={36}
                      className="w-full"
                    />
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
};
