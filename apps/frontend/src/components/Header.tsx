import React, { useState } from 'react';
import { MarketInfo, UserSession } from '../types/exchange';
import {
  ChevronDown,
  ArrowUpRight,
  ArrowDownRight,
  Wallet,
  Clock,
  Sparkles,
  Radio,
  LogOut,
  User,
  ShieldAlert,
  LayoutDashboard,
} from 'lucide-react';

interface HeaderProps {
  currentMarket: MarketInfo;
  availableMarkets: MarketInfo[];
  onSelectMarket: (market: MarketInfo) => void;
  userSession: UserSession;
  onOpenAuth: () => void;
  onOpenDeposit: () => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
  onBackToLanding: () => void;
  onOpenDashboard?: () => void;
  isWsConnected: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  currentMarket,
  availableMarkets,
  onSelectMarket,
  userSession,
  onOpenAuth,
  onOpenDeposit,
  onOpenAdmin,
  onLogout,
  onBackToLanding,
  onOpenDashboard,
  isWsConnected,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const isPositive = currentMarket.change24h >= 0;

  return (
    <header className="w-full bg-[#0a0b0e] border-b border-white/10 text-white px-3 py-2 flex items-center justify-between gap-3 select-none z-30">
      {/* Left: Brand + Market Selector */}
      <div className="flex items-center gap-4 flex-shrink-0">
        <button
          onClick={onBackToLanding}
          className="flex items-center gap-2.5 px-2 py-1 rounded-lg hover:bg-white/5 transition-all text-left"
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
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className="flex items-center gap-2 bg-[#14161f] border border-white/10 hover:border-white/20 px-3 py-1.5 rounded-lg text-sm font-medium transition-all"
          >
            <span className="font-bold">{currentMarket.symbol}</span>
            <span className="text-xs px-1.5 py-0.5 rounded bg-white/10 text-zinc-300 font-mono">
              {currentMarket.maxLeverage}x
            </span>
            <ChevronDown className="w-4 h-4 text-zinc-400" />
          </button>

          {dropdownOpen && (
            <div className="absolute top-full left-0 mt-1.5 w-60 bg-[#151722] border border-white/10 rounded-xl shadow-2xl py-1.5 z-50 backdrop-blur-md">
              <div className="px-3 py-1 text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                Perpetual Markets
              </div>
              {availableMarkets.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    onSelectMarket(m);
                    setDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 flex items-center justify-between text-left hover:bg-white/5 transition-colors ${
                    m.id === currentMarket.id ? 'bg-white/10' : ''
                  }`}
                >
                  <div>
                    <div className="font-bold text-xs">{m.symbol}</div>
                    <div className="text-[10px] text-zinc-400">
                      Vol: ${(m.volume24h / 1e6).toFixed(1)}M
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-mono font-semibold">
                      ${m.markPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </div>
                    <div
                      className={`text-[10px] font-mono font-medium ${
                        m.change24h >= 0 ? 'text-trade-green' : 'text-trade-red'
                      }`}
                    >
                      {m.change24h >= 0 ? '+' : ''}
                      {m.change24h.toFixed(2)}%
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Center: Live Market Ticker Stats */}
      <div className="hidden lg:flex items-center gap-6 overflow-x-auto py-1 text-xs font-sans">
        {/* Mark Price */}
        <div>
          <div className="text-[10px] text-zinc-400 uppercase font-mono">Mark Price</div>
          <div
            className={`font-mono text-sm font-bold tracking-tight ${
              isPositive ? 'text-trade-green' : 'text-trade-red'
            }`}
          >
            ${currentMarket.markPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>

        {/* Index Price */}
        <div>
          <div className="text-[10px] text-zinc-400 uppercase font-mono">Index Price</div>
          <div className="font-mono text-zinc-200 font-medium">
            ${currentMarket.indexPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>

        {/* 24h Change */}
        <div>
          <div className="text-[10px] text-zinc-400 uppercase font-mono">24h Change</div>
          <div
            className={`flex items-center gap-0.5 font-mono font-semibold ${
              isPositive ? 'text-trade-green' : 'text-trade-red'
            }`}
          >
            {isPositive ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
            {isPositive ? '+' : ''}
            {currentMarket.change24h.toFixed(2)}%
          </div>
        </div>

        {/* 24h High / Low */}
        <div>
          <div className="text-[10px] text-zinc-400 uppercase font-mono">24h High / Low</div>
          <div className="font-mono text-zinc-300">
            ${currentMarket.high24h.toFixed(2)} / ${currentMarket.low24h.toFixed(2)}
          </div>
        </div>

        {/* 24h Volume */}
        <div>
          <div className="text-[10px] text-zinc-400 uppercase font-mono">24h Volume</div>
          <div className="font-mono text-zinc-300">
            ${(currentMarket.volume24h / 1e6).toFixed(2)}M
          </div>
        </div>

        {/* 1h Funding Rate */}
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

        {/* Open Interest */}
        <div>
          <div className="text-[10px] text-zinc-400 uppercase font-mono">Open Interest</div>
          <div className="font-mono text-zinc-300">
            ${(currentMarket.openInterest / 1e6).toFixed(1)}M
          </div>
        </div>
      </div>

      {/* Right: Actions, Deposit, Profile, Admin */}
      <div className="flex items-center gap-2.5 flex-shrink-0">
        {/* Toggle back to Landing */}
        <button
          onClick={onBackToLanding}
          className="hidden md:inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 px-3 py-1.5 rounded-full border border-white/10 transition-all font-medium"
        >
          <Sparkles className="w-3.5 h-3.5 text-white" />
          <span>Landing View</span>
        </button>

        {/* Dashboard Link */}
        {onOpenDashboard && (
          <button
            onClick={onOpenDashboard}
            className="hidden md:inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 px-3 py-1.5 rounded-full border border-white/10 transition-all font-medium"
            title="Go to Dashboard"
          >
            <LayoutDashboard className="w-3.5 h-3.5 text-white" />
            <span>Dashboard</span>
          </button>
        )}

        {/* Admin Console Route Access */}
        <button
          onClick={onOpenAdmin}
          className="flex items-center gap-1.5 bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 border border-purple-500/20 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all"
          title="Admin & Engine Routes (POST /admin/market, retry, launch)"
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Admin</span>
        </button>

        {/* Engine WebSocket Status */}
        <div
          className="flex items-center gap-1.5 text-[11px] font-mono px-2 py-1 rounded-md bg-white/5 border border-white/5"
          title={isWsConnected ? 'Connected to live Client-WS' : 'Running responsive real-time simulator'}
        >
          <Radio className={`w-3 h-3 ${isWsConnected ? 'text-emerald-400 animate-pulse' : 'text-amber-400'}`} />
          <span className="hidden sm:inline text-zinc-400">{isWsConnected ? 'Engine Live' : 'Market Stream'}</span>
        </div>

        {/* Deposit / Onramp Button */}
        <button
          onClick={onOpenDeposit}
          className="flex items-center gap-1.5 bg-white text-black hover:bg-zinc-200 px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-sm transition-all"
          title="Deposit Funds (POST /onramp)"
        >
          <Wallet className="w-3.5 h-3.5" />
          <span>Deposit</span>
        </button>

        {/* User Authentication / Wallet */}
        {userSession.token ? (
          <div className="flex items-center gap-2 bg-[#151722] border border-white/10 rounded-lg px-2.5 py-1 text-xs">
            <div className="w-6 h-6 rounded-full bg-zinc-800 flex items-center justify-center text-zinc-300">
              <User className="w-3.5 h-3.5" />
            </div>
            <div className="hidden sm:block text-left">
              <div className="font-semibold text-zinc-200 leading-tight">
                {userSession.username || 'Trader'}
              </div>
              <div className="text-[10px] font-mono text-emerald-400 font-medium">
                ${userSession.balance.toLocaleString(undefined, { minimumFractionDigits: 2 })} USDC
              </div>
            </div>
            <button
              onClick={onLogout}
              className="text-zinc-500 hover:text-red-400 p-1 rounded transition-colors ml-1"
              title="Sign Out & Lock Terminal"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            onClick={onOpenAuth}
            className="bg-[#28282a] hover:bg-[#323234] text-[#c8c8c8] hover:text-white px-3.5 py-1.5 rounded-lg text-xs font-medium border border-white/10 transition-all"
          >
            Sign in
          </button>
        )}
      </div>
    </header>
  );
};
