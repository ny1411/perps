import React, { useState, useEffect, useRef } from 'react';
import { Search, Monitor, Globe, User, LogOut, PlusCircle, ShieldCheck, X } from 'lucide-react';
import { MarketInfo } from '../../types/exchange';

interface BackpackHeaderProps {
  markets: MarketInfo[];
  onSelectMarket: (market: MarketInfo) => void;
  token: string | null;
  username: string | null;
  balance?: number;
  onOpenSignIn: () => void;
  onOpenSignUp: () => void;
  onOpenDeposit: () => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
  onNavigateToLanding?: () => void;
}

export const BackpackHeader: React.FC<BackpackHeaderProps> = ({
  markets,
  onSelectMarket,
  token,
  username,
  balance = 10000,
  onOpenSignIn,
  onOpenSignUp,
  onOpenDeposit,
  onOpenAdmin,
  onLogout,
  onNavigateToLanding,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchDropdownRef = useRef<HTMLDivElement>(null);

  // Shortcut key '/' to focus search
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

  // Close search dropdown on click outside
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

  const filteredMarkets = markets.filter(
    (m) =>
      m.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.baseAsset.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <header className="h-14 bg-[#000000] border-b border-white/10 px-4 flex items-center justify-between gap-4 sticky top-0 z-20 select-none">
      {/* Center/Left: Search Bar */}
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
            placeholder="Search markets, stocks, and more"
            className="w-full bg-[#16171d] text-white text-xs sm:text-sm pl-9 pr-10 py-1.5 rounded-full border border-white/10 placeholder:text-[#8e8e8e] focus:outline-none focus:border-white/30 focus:ring-1 focus:ring-white/20 transition-all"
          />
          <div className="absolute right-3 flex items-center gap-1">
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-[#8e8e8e] hover:text-white"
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

        {/* Live Search Popup Dropdown */}
        {isSearchOpen && (searchQuery.trim().length > 0 || filteredMarkets.length > 0) && (
          <div
            ref={searchDropdownRef}
            className="absolute left-0 right-0 top-full mt-1.5 bg-[#121318] border border-white/15 rounded-2xl shadow-2xl overflow-hidden z-50 max-h-80 overflow-y-auto"
          >
            <div className="p-2 border-b border-white/5 text-[11px] font-semibold text-[#8e8e8e] uppercase tracking-wider px-3">
              Markets & Instruments
            </div>
            {filteredMarkets.length === 0 ? (
              <div className="p-4 text-center text-xs text-[#8e8e8e]">No matching markets found</div>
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
                        <div className="text-xs font-semibold text-white group-hover:text-red-400 transition-colors">
                          {m.symbol}
                        </div>
                        <div className="text-[10px] text-[#8e8e8e]">{m.baseAsset} Perpetual</div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-medium text-white tabular-nums">
                        ${m.markPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </div>
                      <div
                        className={`text-[10px] font-semibold tabular-nums ${
                          m.change24h >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'
                        }`}
                      >
                        {m.change24h >= 0 ? `+${m.change24h}%` : `${m.change24h}%`}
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
        {/* Display / Terminal mode icon */}
        <button
          type="button"
          className="p-1.5 text-[#8e8e8e] hover:text-white rounded-lg hover:bg-white/5 transition-colors hidden sm:flex"
          title="Display options"
        >
          <Monitor className="w-4 h-4" />
        </button>

        {/* Globe / Language icon */}
        <button
          type="button"
          className="p-1.5 text-[#8e8e8e] hover:text-white rounded-lg hover:bg-white/5 transition-colors hidden sm:flex"
          title="Region / Language: English (US)"
        >
          <Globe className="w-4 h-4" />
        </button>

        {/* Auth Buttons or User Profile */}
        {!token ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenSignIn}
              className="h-8 px-3.5 rounded-full bg-[#28282a] text-white hover:bg-[#323234] border border-white/10 text-xs font-medium transition-all"
            >
              Log in
            </button>
            <button
              type="button"
              onClick={onOpenSignUp}
              className="h-8 px-4 rounded-full bg-white text-black hover:bg-white/90 text-xs font-semibold shadow-md transition-all"
            >
              Sign up
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {/* Quick Deposit button */}
            <button
              type="button"
              onClick={onOpenDeposit}
              className="h-8 px-3 rounded-full bg-[#00c087]/15 text-[#00c087] hover:bg-[#00c087]/25 border border-[#00c087]/30 text-xs font-semibold flex items-center gap-1.5 transition-all"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Deposit</span>
            </button>

            {/* Landing View button */}
            {onNavigateToLanding && (
              <button
                type="button"
                onClick={onNavigateToLanding}
                className="h-8 px-3 rounded-full bg-white/5 hover:bg-white/10 text-white border border-white/10 text-xs font-medium flex items-center gap-1.5 transition-all hidden md:flex"
                title="View Landing Page"
              >
                <Globe className="w-3.5 h-3.5 text-zinc-300" />
                <span>Landing View</span>
              </button>
            )}

            {/* Admin button */}
            <button
              type="button"
              onClick={onOpenAdmin}
              className="h-8 px-3 rounded-full bg-white/10 text-white hover:bg-white/15 border border-white/15 text-xs font-medium flex items-center gap-1.5 transition-all hidden md:flex"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Admin</span>
            </button>

            {/* User Avatar & Logout */}
            <div className="flex items-center gap-2 pl-2 border-l border-white/10">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-xs font-semibold text-white">
                  {username ? username.charAt(0).toUpperCase() : 'U'}
                </div>
                <div className="hidden lg:flex flex-col text-left">
                  <span className="text-xs font-medium text-white leading-tight">{username || 'Trader'}</span>
                  <span className="text-[10px] text-[#8e8e8e] leading-tight">
                    ${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={onLogout}
                className="p-1.5 text-[#8e8e8e] hover:text-rose-400 rounded-lg hover:bg-white/5 transition-colors"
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
