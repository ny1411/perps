import React, { useEffect, useRef, useState } from 'react';
import { formatPrice, type MarketInfo } from '../../types/exchange';
import {
  Globe,
  LogOut,
  PlusCircle,
  Radio,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';

interface BackpackHeaderProps {
  markets: MarketInfo[];
  onSelectMarket: (market: MarketInfo) => void;
  token: string | null;
  username: string | null;
  balance?: number;
  isWsConnected?: boolean;
  isAdmin?: boolean;
  onOpenSignIn: () => void;
  onOpenSignUp: () => void;
  onOpenDeposit: () => void;
  onOpenAdmin: () => void;
  onOpenProfile?: () => void;
  onLogout: () => void;
  onNavigateToLanding?: () => void;
}

export const BackpackHeader: React.FC<BackpackHeaderProps> = ({
  markets,
  onSelectMarket,
  token,
  username,
  balance = 0,
  isWsConnected = false,
  isAdmin = false,
  onOpenSignIn,
  onOpenSignUp,
  onOpenDeposit,
  onOpenAdmin,
  onOpenProfile,
  onLogout,
  onNavigateToLanding,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement !== searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setIsSearchOpen(true);
      }
      if (e.key === 'Escape') {
        setIsSearchOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        searchDropdownRef.current &&
        !searchDropdownRef.current.contains(e.target as Node) &&
        searchInputRef.current &&
        !searchInputRef.current.contains(e.target as Node)
      ) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const q = searchQuery.trim().toLowerCase();
  const filteredMarkets = markets.filter(
    (m) =>
      !q ||
      m.symbol.toLowerCase().includes(q) ||
      (m.slug && m.slug.toLowerCase().includes(q)) ||
      m.baseAsset.toLowerCase().includes(q)
  );

  return (
    <header className="h-14 bg-[#000000] border-b border-white/10 px-4 flex items-center justify-between gap-4 sticky top-0 z-20 select-none">
      {/* Search Bar */}
      <div className="relative flex-1 max-w-md">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-[#8e8e8e] absolute left-3.5 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setIsSearchOpen(true);
            }}
            onFocus={() => setIsSearchOpen(true)}
            placeholder="Search perpetual markets..."
            className="w-full bg-[#16171d] text-white text-xs sm:text-sm pl-9 pr-10 py-1.5 rounded-full border border-white/10 placeholder:text-[#8e8e8e] focus:outline-none focus:border-white/30 focus:ring-1 focus:ring-white/20 transition-all"
          />
          <div className="absolute right-3 flex items-center gap-1">
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-[#8e8e8e] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <span className="w-4 h-4 rounded border border-white/20 bg-white/5 text-[10px] text-[#8e8e8e] flex items-center justify-center font-mono">
                /
              </span>
            )}
          </div>
        </div>

        {isSearchOpen && (
          <div
            ref={searchDropdownRef}
            className="absolute left-0 right-0 top-full mt-1.5 bg-[#121318] border border-white/15 rounded-2xl shadow-2xl overflow-hidden z-50 max-h-80 overflow-y-auto"
          >
            <div className="p-2 border-b border-white/5 text-[11px] font-semibold text-[#8e8e8e] uppercase tracking-wider px-3">
              Perpetual Markets ({filteredMarkets.length})
            </div>
            {filteredMarkets.length === 0 ? (
              <div className="p-4 text-center text-xs text-[#8e8e8e]">
                {markets.length === 0
                  ? 'No markets initialized yet'
                  : 'No matching markets found'}
              </div>
            ) : (
              <div className="divide-y divide-white/5">
                {filteredMarkets.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onSelectMarket(m);
                      setIsSearchOpen(false);
                      setSearchQuery('');
                    }}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-white/5 transition-colors group cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-6 h-6 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-white">
                        {m.baseAsset.slice(0, 2)}
                      </div>
                      <div>
                        <div className="text-xs font-semibold text-white group-hover:text-emerald-400 transition-colors">
                          {m.symbol}
                        </div>
                        <div className="text-[10px] text-[#8e8e8e]">
                          {m.slug || m.baseAsset} · Max {m.maxLeverage}x
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-mono font-medium text-white tabular-nums">
                        {m.markPrice > 0 ? `$${formatPrice(m.markPrice)}` : '—'}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400">
                        FR {(m.fundingRate * 100).toFixed(4)}%
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
        <div
          className="hidden sm:flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-full bg-white/5 border border-white/10"
          title={isWsConnected ? 'Connected to Client-WS' : 'Reconnecting to Client-WS'}
        >
          <Radio
            className={`w-3 h-3 ${isWsConnected ? 'text-emerald-400 animate-pulse' : 'text-amber-400'}`}
          />
          <span className="text-zinc-300">{isWsConnected ? 'WS Live' : 'WS Offline'}</span>
        </div>

        {!token ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenSignIn}
              className="h-8 px-3.5 rounded-full bg-[#28282a] text-white hover:bg-[#323234] border border-white/10 text-xs font-medium transition-all cursor-pointer"
            >
              Log in
            </button>
            <button
              type="button"
              onClick={onOpenSignUp}
              className="h-8 px-4 rounded-full bg-white text-black hover:bg-white/90 text-xs font-semibold shadow-md transition-all cursor-pointer"
            >
              Sign up
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenDeposit}
              className="h-8 px-3 rounded-full bg-[#00c087]/15 text-[#00c087] hover:bg-[#00c087]/25 border border-[#00c087]/30 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Deposit</span>
            </button>

            {onNavigateToLanding && (
              <button
                type="button"
                onClick={onNavigateToLanding}
                className="h-8 px-3 rounded-full bg-white/5 hover:bg-white/10 text-white border border-white/10 text-xs font-medium items-center gap-1.5 transition-all hidden md:flex cursor-pointer"
                title="View Landing Page"
              >
                <Globe className="w-3.5 h-3.5 text-zinc-300" />
                <span>Landing</span>
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="h-8 px-3 rounded-full bg-white/10 text-white hover:bg-white/15 border border-white/15 text-xs font-medium items-center gap-1.5 transition-all hidden md:flex cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Admin</span>
              </button>
            )}

            <div className="flex items-center gap-2 pl-2 border-l border-white/10">
              <button
                type="button"
                onClick={onOpenProfile}
                className="flex items-center gap-2 hover:opacity-85 transition-opacity cursor-pointer"
                title="Open Profile & Risk Overview"
              >
                <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-xs font-semibold text-white">
                  {username ? username.charAt(0).toUpperCase() : 'U'}
                </div>
                <div className="hidden lg:flex flex-col text-left">
                  <span className="text-xs font-medium text-white leading-tight">
                    {username || 'Trader'}
                  </span>
                  <span className="text-[10px] text-[#8e8e8e] leading-tight font-mono">
                    ${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={onLogout}
                className="p-1.5 text-[#8e8e8e] hover:text-rose-400 rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
                title="Log out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
