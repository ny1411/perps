import React, { useState } from 'react';
import { MarketInfo } from '../../types/exchange';
import { AreaSparkline } from './AreaSparkline';
import { ArrowUpRight, ArrowDownRight, Search, Star, SlidersHorizontal } from 'lucide-react';
import { motion } from 'framer-motion';

interface MarketsTableProps {
  markets: MarketInfo[];
  onSelectMarket: (market: MarketInfo) => void;
}

export const MarketsTable: React.FC<MarketsTableProps> = ({ markets, onSelectMarket }) => {
  const [filterTab, setFilterTab] = useState<'all' | 'crypto' | 'tradfi' | 'gainers'>('all');
  const [search, setSearch] = useState('');
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});
  const [sortField, setSortField] = useState<'symbol' | 'price' | 'change' | 'volume'>('volume');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const toggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Mock TradFi / Stock markets if not already present
  const extendedMarkets = [
    ...markets,
    {
      id: 'NVDA-PERP',
      symbol: 'NVDA-PERP',
      baseAsset: 'NVDA',
      quoteAsset: 'USDC',
      markPrice: 141.54,
      indexPrice: 141.5,
      change24h: -3.12,
      high24h: 147.2,
      low24h: 139.8,
      volume24h: 920000000,
      fundingRate: 0.00008,
      fundingCountdown: '34:12',
      openInterest: 180000000,
      maxLeverage: 20,
      stepSize: 0.1,
      tickSize: 0.01,
    },
    {
      id: 'SPY-PERP',
      symbol: 'SPY-PERP',
      baseAsset: 'SPY',
      quoteAsset: 'USDC',
      markPrice: 588.35,
      indexPrice: 588.2,
      change24h: -1.0,
      high24h: 592.1,
      low24h: 586.4,
      volume24h: 1450000000,
      fundingRate: 0.00005,
      fundingCountdown: '34:12',
      openInterest: 310000000,
      maxLeverage: 20,
      stepSize: 0.01,
      tickSize: 0.01,
    },
    {
      id: 'AAPL-PERP',
      symbol: 'AAPL-PERP',
      baseAsset: 'AAPL',
      quoteAsset: 'USDC',
      markPrice: 226.75,
      indexPrice: 226.7,
      change24h: 1.15,
      high24h: 228.4,
      low24h: 224.2,
      volume24h: 630000000,
      fundingRate: 0.00006,
      fundingCountdown: '34:12',
      openInterest: 120000000,
      maxLeverage: 20,
      stepSize: 0.01,
      tickSize: 0.01,
    },
  ];

  const filtered = extendedMarkets
    .filter((m) => {
      const matchSearch =
        m.symbol.toLowerCase().includes(search.toLowerCase()) ||
        m.baseAsset.toLowerCase().includes(search.toLowerCase());
      if (!matchSearch) return false;

      if (filterTab === 'crypto') {
        return ['SOL', 'BTC', 'ETH', 'SUI'].includes(m.baseAsset);
      }
      if (filterTab === 'tradfi') {
        return ['NVDA', 'SPY', 'AAPL'].includes(m.baseAsset);
      }
      if (filterTab === 'gainers') {
        return m.change24h > 0;
      }
      return true;
    })
    .sort((a, b) => {
      const mult = sortOrder === 'asc' ? 1 : -1;
      if (sortField === 'symbol') return a.symbol.localeCompare(b.symbol) * mult;
      if (sortField === 'price') return (a.markPrice - b.markPrice) * mult;
      if (sortField === 'change') return (a.change24h - b.change24h) * mult;
      if (sortField === 'volume') return (a.volume24h - b.volume24h) * mult;
      return 0;
    });

  const handleSort = (field: 'symbol' | 'price' | 'change' | 'volume') => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  return (
    <section className="flex flex-col gap-4 select-none">
      {/* Top Controls: Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Category Tabs */}
        <div className="flex items-center bg-[#16171d] rounded-full p-1 border border-white/10 text-xs font-medium">
          <button
            type="button"
            onClick={() => setFilterTab('all')}
            className={`px-3.5 py-1.5 rounded-full transition-all ${
              filterTab === 'all'
                ? 'bg-[#28282a] text-white shadow-sm font-semibold'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            All Markets
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('crypto')}
            className={`px-3.5 py-1.5 rounded-full transition-all ${
              filterTab === 'crypto'
                ? 'bg-[#28282a] text-white shadow-sm font-semibold'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            Crypto Futures
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('tradfi')}
            className={`px-3.5 py-1.5 rounded-full transition-all ${
              filterTab === 'tradfi'
                ? 'bg-[#28282a] text-white shadow-sm font-semibold'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            TradFi / Stocks
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('gainers')}
            className={`px-3.5 py-1.5 rounded-full transition-all ${
              filterTab === 'gainers'
                ? 'bg-[#28282a] text-white shadow-sm font-semibold'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            Top Gainers
          </button>
        </div>

        {/* Search Input */}
        <div className="relative w-full sm:w-56">
          <Search className="w-3.5 h-3.5 text-[#8e8e8e] absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter markets..."
            className="w-full bg-[#16171d] text-white text-xs pl-8 pr-3 py-1.5 rounded-full border border-white/10 placeholder:text-[#8e8e8e] focus:outline-none focus:border-white/30"
          />
        </div>
      </div>

      {/* Markets Table */}
      <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#121318] shadow-lg">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-white/10 bg-[#16171d]/60 text-[#8e8e8e] uppercase tracking-wider text-[11px] font-semibold">
              <th className="py-3 px-4 w-10 text-center">★</th>
              <th
                onClick={() => handleSort('symbol')}
                className="py-3 px-4 cursor-pointer hover:text-white transition-colors"
              >
                Market
              </th>
              <th
                onClick={() => handleSort('price')}
                className="py-3 px-4 cursor-pointer hover:text-white transition-colors"
              >
                Price
              </th>
              <th
                onClick={() => handleSort('change')}
                className="py-3 px-4 cursor-pointer hover:text-white transition-colors"
              >
                24h Change
              </th>
              <th className="py-3 px-4 hidden md:table-cell">24h High / Low</th>
              <th
                onClick={() => handleSort('volume')}
                className="py-3 px-4 cursor-pointer hover:text-white transition-colors hidden lg:table-cell"
              >
                24h Volume
              </th>
              <th className="py-3 px-4 hidden sm:table-cell text-center">7d Trend</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5 font-medium">
            {filtered.map((market) => {
              const isPos = market.change24h >= 0;
              const isFav = !!favorites[market.id];
              // Synthetic 7-day sparkline based on mark price & change
              const spark = [
                market.markPrice * (1 - market.change24h * 0.007),
                market.markPrice * (1 - market.change24h * 0.005),
                market.markPrice * (1 + market.change24h * 0.002),
                market.markPrice * (1 - market.change24h * 0.003),
                market.markPrice * (1 + market.change24h * 0.006),
                market.markPrice,
              ];

              return (
                <tr
                  key={market.id}
                  onClick={() => onSelectMarket(market)}
                  className="hover:bg-white/[0.04] transition-colors cursor-pointer group"
                >
                  {/* Star Favorite */}
                  <td className="py-3.5 px-4 text-center">
                    <button
                      type="button"
                      onClick={(e) => toggleFavorite(market.id, e)}
                      className="text-zinc-600 hover:text-amber-400 transition-colors"
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          isFav ? 'text-amber-400 fill-amber-400' : 'text-zinc-600'
                        }`}
                      />
                    </button>
                  </td>

                  {/* Market / Symbol */}
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-2.5">
                      <div className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-white flex-shrink-0">
                        {market.baseAsset.slice(0, 2)}
                      </div>
                      <div>
                        <div className="font-semibold text-white group-hover:text-red-400 transition-colors flex items-center gap-1.5">
                          <span>{market.symbol}</span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/10 text-zinc-300 font-normal">
                            Perp
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8e8e8e]">{market.baseAsset}</div>
                      </div>
                    </div>
                  </td>

                  {/* Last Price */}
                  <td className="py-3.5 px-4 font-semibold text-white tabular-nums text-sm">
                    ${market.markPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>

                  {/* 24h Change */}
                  <td className="py-3.5 px-4">
                    <div
                      className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums ${
                        isPos
                          ? 'bg-[#00c087]/15 text-[#00c087] border border-[#00c087]/20'
                          : 'bg-[#f6465d]/15 text-[#f6465d] border border-[#f6465d]/20'
                      }`}
                    >
                      {isPos ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                      <span>{isPos ? `+${market.change24h}%` : `${market.change24h}%`}</span>
                    </div>
                  </td>

                  {/* 24h High / Low */}
                  <td className="py-3.5 px-4 hidden md:table-cell tabular-nums text-zinc-300 text-[11px]">
                    <div>${market.high24h.toLocaleString()}</div>
                    <div className="text-[#8e8e8e]">${market.low24h.toLocaleString()}</div>
                  </td>

                  {/* 24h Volume */}
                  <td className="py-3.5 px-4 hidden lg:table-cell tabular-nums text-zinc-300 text-xs">
                    ${(market.volume24h / 1_000_000).toFixed(1)}M
                  </td>

                  {/* 7d Trend Sparkline */}
                  <td className="py-3.5 px-4 hidden sm:table-cell text-center">
                    <div className="flex justify-center">
                      <AreaSparkline
                        data={spark}
                        isPositive={isPos}
                        width={90}
                        height={26}
                      />
                    </div>
                  </td>

                  {/* Action CTA: Trade Button */}
                  <td className="py-3.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectMarket(market);
                      }}
                      className="px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 font-semibold text-xs shadow transition-all cursor-pointer"
                    >
                      Trade
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};
