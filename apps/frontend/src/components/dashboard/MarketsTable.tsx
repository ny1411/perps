import React, { useState } from 'react';
import { formatPrice, type MarketInfo } from '../../types/exchange';
import { AreaSparkline } from './AreaSparkline';
import { Search, ShieldAlert, Star } from 'lucide-react';

interface MarketsTableProps {
  markets: MarketInfo[];
  onSelectMarket: (market: MarketInfo) => void;
  onOpenAdmin?: () => void;
  isAdmin?: boolean;
}

export const MarketsTable: React.FC<MarketsTableProps> = ({
  markets,
  onSelectMarket,
  onOpenAdmin,
  isAdmin = false,
}) => {
  const [filterTab, setFilterTab] = useState<'all' | 'healthy' | 'favorites'>('all');
  const [search, setSearch] = useState('');
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});
  const [sortField, setSortField] = useState<'symbol' | 'price' | 'funding'>('symbol');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  const toggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filtered = markets
    .filter((m) => {
      const q = search.trim().toLowerCase();
      const matchSearch =
        !q ||
        m.symbol.toLowerCase().includes(q) ||
        (m.slug && m.slug.toLowerCase().includes(q)) ||
        m.baseAsset.toLowerCase().includes(q);
      if (!matchSearch) return false;

      if (filterTab === 'healthy') {
        return m.isOracleHealthy === true;
      }
      if (filterTab === 'favorites') {
        return !!favorites[m.id];
      }
      return true;
    })
    .sort((a, b) => {
      const mult = sortOrder === 'asc' ? 1 : -1;
      if (sortField === 'symbol') return a.symbol.localeCompare(b.symbol) * mult;
      if (sortField === 'price') return (a.markPrice - b.markPrice) * mult;
      if (sortField === 'funding') return (a.fundingRate - b.fundingRate) * mult;
      return 0;
    });

  const handleSort = (field: 'symbol' | 'price' | 'funding') => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(field === 'symbol' ? 'asc' : 'desc');
    }
  };

  return (
    <section className="flex flex-col gap-4 ">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center bg-[#1c1c1c] rounded-full p-1 border border-white/10 text-xs font-medium">
          <button
            type="button"
            onClick={() => setFilterTab('all')}
            className={`px-3.5 py-1.5 rounded-full transition-all cursor-pointer ${
              filterTab === 'all'
                ? 'bg-[#28282a] text-white shadow-sm font-semibold'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            All Markets ({markets.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('healthy')}
            className={`px-3.5 py-1.5 rounded-full transition-all cursor-pointer ${
              filterTab === 'healthy'
                ? 'bg-[#28282a] text-white shadow-sm font-semibold'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            Active Oracle
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('favorites')}
            className={`px-3.5 py-1.5 rounded-full transition-all cursor-pointer ${
              filterTab === 'favorites'
                ? 'bg-[#28282a] text-white shadow-sm font-semibold'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            Favorites
          </button>
        </div>

        <div className="relative w-full sm:w-56">
          <Search className="w-3.5 h-3.5 text-[#8e8e8e] absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter markets..."
            className="w-full bg-[#1c1c1c] text-white text-xs pl-8 pr-3 py-1.5 rounded-full border border-white/10 placeholder:text-[#8e8e8e] focus:outline-none focus:border-white/30"
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#161616] shadow-lg">
        {markets.length === 0 ? (
          <div className="py-12 px-6 text-center flex flex-col items-center gap-3">
            <ShieldAlert className="w-8 h-8 text-emerald-400 opacity-80" />
            <div className="text-sm font-semibold text-white">No Markets Configured Yet</div>
            <p className="text-xs text-[#8e8e8e] max-w-md">
              {isAdmin && onOpenAdmin
                ? 'Create your first market with paired Binance/Backpack spot oracle feeds via Market Control.'
                : 'No perpetual markets are available yet.'}
            </p>
            {isAdmin && onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="mt-1 px-4 py-2 rounded-full bg-white text-black hover:bg-zinc-200 font-semibold text-xs cursor-pointer"
              >
                Create Market
              </button>
            )}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 px-6 text-center text-xs text-[#8e8e8e]">
            No markets match the current filter.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 bg-[#1c1c1c]/60 text-[#8e8e8e] uppercase tracking-wider text-[11px] font-semibold">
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
                  Mark Price
                </th>
                <th className="py-3 px-4 hidden md:table-cell">Index Price</th>
                <th
                  onClick={() => handleSort('funding')}
                  className="py-3 px-4 cursor-pointer hover:text-white transition-colors"
                >
                  1h Funding
                </th>
                <th className="py-3 px-4 hidden sm:table-cell">Max Lev</th>
                <th className="py-3 px-4 hidden lg:table-cell">Oracle</th>
                <th className="py-3 px-4 hidden sm:table-cell text-center">Live Trend</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-medium">
              {filtered.map((market) => {
                const isFav = !!favorites[market.id];
                const history = market.priceHistory ?? [];
                const isUp =
                  history.length >= 2 ? history[history.length - 1] >= history[0] : true;

                return (
                  <tr
                    key={market.id}
                    onClick={() => onSelectMarket(market)}
                    className="hover:bg-white/[0.04] transition-colors cursor-pointer group"
                  >
                    <td className="py-3.5 px-4 text-center">
                      <button
                        type="button"
                        onClick={(e) => toggleFavorite(market.id, e)}
                        className="text-zinc-600 hover:text-amber-400 transition-colors cursor-pointer"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            isFav ? 'text-amber-400 fill-amber-400' : 'text-zinc-600'
                          }`}
                        />
                      </button>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        {market.imageUrl ? (
                          <img
                            src={market.imageUrl}
                            alt={market.baseAsset}
                            className="w-7 h-7 rounded-full object-cover bg-white/10 flex-shrink-0"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-white flex-shrink-0">
                            {market.baseAsset.slice(0, 2)}
                          </div>
                        )}
                        <div>
                          <div className="font-semibold text-white group-hover:text-emerald-400 transition-colors flex items-center gap-1.5">
                            <span>{market.symbol}</span>
                            <span className="text-[10px] px-1.5 rounded bg-white/10 text-zinc-300 font-normal">
                              Perp
                            </span>
                          </div>
                          <div className="text-[11px] text-[#8e8e8e]">
                            {market.slug || market.baseAsset}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 font-mono font-semibold text-white tabular-nums text-sm">
                      {market.markPrice > 0
                        ? `$${formatPrice(market.markPrice)}`
                        : history.length > 0
                          ? `$${formatPrice(history[history.length - 1])}`
                          : '—'}
                    </td>

                    <td className="py-3.5 px-4 hidden md:table-cell font-mono tabular-nums text-zinc-300">
                      {market.indexPrice > 0 ? `$${formatPrice(market.indexPrice)}` : '—'}
                    </td>

                    <td className="py-3.5 px-4 font-mono tabular-nums">
                      <div
                        className={
                          market.fundingRate >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'
                        }
                      >
                        {(market.fundingRate * 100).toFixed(4)}%
                      </div>
                      <div className="text-[10px] text-[#8e8e8e]">
                        {market.fundingCountdown}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 hidden sm:table-cell font-mono text-zinc-300">
                      {market.maxLeverage}x
                    </td>

                    <td className="py-3.5 px-4 hidden lg:table-cell">
                      {market.isOracleHealthy === true ? (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#00c087]/15 text-[#00c087] border border-[#00c087]/20">
                          Healthy
                        </span>
                      ) : market.isOracleHealthy === false ? (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#f6465d]/15 text-[#f6465d] border border-[#f6465d]/20">
                          Frozen
                        </span>
                      ) : (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/10 text-zinc-400">
                          Awaiting Tick
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 hidden sm:table-cell text-center">
                      {history.length >= 2 ? (
                        <div className="flex justify-center">
                          <AreaSparkline
                            data={history}
                            isPositive={isUp}
                            width={90}
                            height={26}
                          />
                        </div>
                      ) : (
                        <span className="text-[11px] text-zinc-600 font-mono">—</span>
                      )}
                    </td>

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
        )}
      </div>
    </section>
  );
};
