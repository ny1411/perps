import React, { useState } from 'react';
import { formatPrice, type MarketInfo, type UserSession } from '../types/exchange';
import {
  ChevronDown,
  Wallet,
  Clock,
  Sparkles,
  Radio,
  LogOut,
  User,
  ShieldAlert,
  LayoutDashboard,
  AlertTriangle,
} from 'lucide-react';

interface HeaderProps {
  currentMarket: MarketInfo | null;
  availableMarkets: MarketInfo[];
  onSelectMarket: (market: MarketInfo) => void;
  userSession: UserSession;
  isAdmin?: boolean;
  onOpenAuth: () => void;
  onOpenDeposit: () => void;
  onOpenAdmin: () => void;
  onOpenProfile?: () => void;
  onLogout: () => void;
  onBackToLanding: () => void;
  onOpenDashboard?: () => void;
  isWsConnected: boolean;
  oracleHealthy?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  currentMarket,
  availableMarkets,
  onSelectMarket,
  userSession,
  isAdmin = false,
  onOpenAuth,
  onOpenDeposit,
  onOpenAdmin,
  onOpenProfile,
  onLogout,
  onBackToLanding,
  onOpenDashboard,
  isWsConnected,
  oracleHealthy,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const resolvedOracleHealthy =
    oracleHealthy !== undefined ? oracleHealthy : currentMarket?.isOracleHealthy;

  return (
    <header className="w-full bg-[#0a0b0e] border-b border-white/10 text-white px-3 py-2 flex items-center justify-between gap-3 select-none z-30">
      {/* Left: Brand + Market Selector */}
      <div className="flex items-center gap-3 sm:gap-4 flex-shrink-0">
        <button
          type="button"
          onClick={onBackToLanding}
          className="flex items-center gap-2.5 px-2 py-1 rounded-lg hover:bg-white/5 transition-all text-left cursor-pointer"
          title="Return to Landing Page"
        >
          <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center p-1 shadow-sm">
            <img src="/assets/logo.webp" alt="Logo" className="w-6 h-6 object-contain" />
          </div>
          <div className="hidden sm:block">
            <span className="font-bold tracking-tight text-sm font-sans block leading-none">
              INTELLIGENCE
            </span>
            <span className="text-[10px] text-zinc-400 font-mono tracking-wider">
              PERP DEX
            </span>
          </div>
        </button>

        {/* Market Selector Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className="flex items-center gap-2 bg-[#14161f] border border-white/10 hover:border-white/20 px-3 py-1.5 rounded-lg text-sm font-medium transition-all cursor-pointer"
          >
            <span className="font-bold">{currentMarket?.symbol || 'No Markets'}</span>
            {currentMarket && (
              <span className="text-xs px-1.5 py-0.5 rounded bg-white/10 text-zinc-300 font-mono">
                {currentMarket.maxLeverage}x
              </span>
            )}
            <ChevronDown className="w-4 h-4 text-zinc-400" />
          </button>

          {dropdownOpen && (
            <div className="absolute top-full left-0 mt-1.5 w-64 bg-[#151722] border border-white/10 rounded-xl shadow-2xl py-1.5 z-50 backdrop-blur-md max-h-80 overflow-y-auto">
              <div className="px-3 py-1 text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                Perpetual Markets ({availableMarkets.length})
              </div>
              {availableMarkets.length === 0 ? (
                <div className="px-3 py-3 text-xs text-zinc-400">
                  {isAdmin
                    ? 'No markets configured yet. Create one in Admin.'
                    : 'No markets configured yet.'}
                </div>
              ) : (
                availableMarkets.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onSelectMarket(m);
                      setDropdownOpen(false);
                    }}
                    className={`w-full px-3 py-2 flex items-center justify-between text-left hover:bg-white/5 transition-colors cursor-pointer ${
                      m.id === currentMarket?.id ? 'bg-white/10' : ''
                    }`}
                  >
                    <div>
                      <div className="font-bold text-xs">{m.symbol}</div>
                      <div className="text-[10px] text-zinc-400 font-mono">
                        Max {m.maxLeverage}x · {m.slug || m.baseAsset}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-mono font-semibold">
                        {m.markPrice > 0 ? `$${formatPrice(m.markPrice)}` : '—'}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400">
                        FR {(m.fundingRate * 100).toFixed(4)}%
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center: Live Market Ticker Stats */}
      {currentMarket && (
        <div className="hidden lg:flex items-center gap-6 overflow-x-auto py-1 text-xs font-sans">
          <div>
            <div className="text-[10px] text-zinc-400 uppercase font-mono">Mark Price</div>
            <div className="font-mono text-sm font-bold tracking-tight text-white">
              {currentMarket.markPrice > 0 ? `$${formatPrice(currentMarket.markPrice)}` : '—'}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-zinc-400 uppercase font-mono">Index Price</div>
            <div className="font-mono text-zinc-200 font-medium">
              {currentMarket.indexPrice > 0 ? `$${formatPrice(currentMarket.indexPrice)}` : '—'}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-zinc-400 uppercase font-mono">Last Trade</div>
            <div className="font-mono text-zinc-300 font-medium">
              {currentMarket.lastTradedPrice && currentMarket.lastTradedPrice > 0
                ? `$${formatPrice(currentMarket.lastTradedPrice)}`
                : '—'}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-zinc-400 uppercase font-mono flex items-center gap-1">
              <Clock className="w-3 h-3 text-zinc-500" />
              Funding / Countdown
            </div>
            <div className="font-mono text-zinc-300 flex items-center gap-1.5">
              <span className={currentMarket.fundingRate >= 0 ? 'text-trade-green' : 'text-trade-red'}>
                {(currentMarket.fundingRate * 100).toFixed(4)}%
              </span>
              <span className="text-zinc-500 text-[11px]">{currentMarket.fundingCountdown}</span>
            </div>
          </div>

          <div>
            <div className="text-[10px] text-zinc-400 uppercase font-mono">Oracle Status</div>
            <div className="font-mono text-[11px] flex items-center gap-1">
              {!isWsConnected ? (
                <span className="text-amber-400">WS Disconnected</span>
              ) : resolvedOracleHealthy === false ? (
                <span className="text-trade-red flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  Frozen (Stale/Down)
                </span>
              ) : resolvedOracleHealthy === true ? (
                <span className="text-trade-green">Healthy</span>
              ) : (
                <span className="text-zinc-400">Awaiting Tick</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Right: Actions, Deposit, Profile, Admin */}
      <div className="flex items-center gap-2 flex-shrink-0">
        <button
          type="button"
          onClick={onBackToLanding}
          className="hidden xl:inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 px-3 py-1.5 rounded-full border border-white/10 transition-all font-medium cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-white" />
          <span>Landing</span>
        </button>

        {onOpenDashboard && (
          <button
            type="button"
            onClick={onOpenDashboard}
            className="hidden md:inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 px-3 py-1.5 rounded-full border border-white/10 transition-all font-medium cursor-pointer"
            title="Go to Dashboard"
          >
            <LayoutDashboard className="w-3.5 h-3.5 text-white" />
            <span>Dashboard</span>
          </button>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={onOpenAdmin}
            className="flex items-center gap-1.5 bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 border border-purple-500/20 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer"
            title="Admin & Engine Routes (/admin)"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Admin</span>
          </button>
        )}

        <div
          className="flex items-center gap-1.5 text-[11px] font-mono px-2 py-1 rounded-md bg-white/5 border border-white/5"
          title={
            !isWsConnected
              ? 'Disconnected from Client-WS (reconnecting...)'
              : resolvedOracleHealthy === false
              ? 'WS connected, but engine oracle feed is down/stale'
              : 'Connected to live Client-WS'
          }
        >
          <Radio
            className={`w-3 h-3 ${
              !isWsConnected
                ? 'text-amber-400'
                : resolvedOracleHealthy === false
                ? 'text-red-400'
                : 'text-emerald-400 animate-pulse'
            }`}
          />
          <span className="hidden sm:inline text-zinc-400">
            {!isWsConnected
              ? 'WS Offline'
              : resolvedOracleHealthy === false
              ? 'Oracle Paused'
              : 'Engine Live'}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenDeposit}
          className="flex items-center gap-1.5 bg-white text-black hover:bg-zinc-200 px-3 py-1.5 rounded-lg text-xs font-semibold shadow-sm transition-all cursor-pointer"
          title="Deposit Funds (POST /onramp)"
        >
          <Wallet className="w-3.5 h-3.5" />
          <span>Deposit</span>
        </button>

        {userSession.token ? (
          <div className="flex items-center gap-1.5 bg-[#151722] border border-white/10 rounded-lg px-2 py-1 text-xs">
            <button
              type="button"
              onClick={onOpenProfile}
              className="flex items-center gap-2 hover:opacity-85 transition-opacity cursor-pointer"
              title="Open Account & Risk Profile"
            >
              <div className="w-6 h-6 rounded-full bg-zinc-800 flex items-center justify-center text-zinc-300">
                <User className="w-3.5 h-3.5" />
              </div>
              <div className="hidden sm:block text-left">
                <div className="font-semibold text-zinc-200 leading-tight">
                  {userSession.username || 'Trader'}
                </div>
                <div className="text-[10px] font-mono text-emerald-400 font-medium">
                  ${userSession.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="text-zinc-500 hover:text-red-400 p-1 rounded transition-colors cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="bg-[#28282a] hover:bg-[#323234] text-[#c8c8c8] hover:text-white px-3.5 py-1.5 rounded-lg text-xs font-medium border border-white/10 transition-all cursor-pointer"
          >
            Sign in
          </button>
        )}
      </div>
    </header>
  );
};
