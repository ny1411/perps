import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { BackpackSidebar } from './BackpackSidebar';
import { BackpackHeader } from './BackpackHeader';
import { BackpackRightSidebar } from './BackpackRightSidebar';
import { HeroMarketCard } from './HeroMarketCard';
import { WeekendTradingSection } from './WeekendTradingSection';
import { MoversSection } from './MoversSection';
import { MarketsTable } from './MarketsTable';
import { AccountOverviewBanner } from './AccountOverviewBanner';
import { AuthModal } from '../AuthModal';
import { OnrampModal } from '../OnrampModal';
import { AdminModal } from '../AdminModal';
import { MarketInfo, mergeMarketCatalog } from '../../types/exchange';
import { motion } from 'framer-motion';
import { isAuthenticated, apiGetDashboard, safeApiCall } from '../../services/api';

const DEFAULT_MARKETS: MarketInfo[] = [
  {
    id: 'SOL-PERP',
    symbol: 'SOL-PERP',
    baseAsset: 'SOL',
    quoteAsset: 'USDC',
    markPrice: 182.45,
    indexPrice: 182.42,
    change24h: 4.82,
    high24h: 185.1,
    low24h: 173.8,
    volume24h: 412500000,
    fundingRate: 0.00012,
    fundingCountdown: '34:12',
    openInterest: 84200000,
    maxLeverage: 50,
    stepSize: 0.01,
    tickSize: 0.01,
  },
  {
    id: 'BTC-PERP',
    symbol: 'BTC-PERP',
    baseAsset: 'BTC',
    quoteAsset: 'USDC',
    markPrice: 92450.0,
    indexPrice: 92430.5,
    change24h: 2.15,
    high24h: 93800.0,
    low24h: 90200.0,
    volume24h: 1850000000,
    fundingRate: 0.00008,
    fundingCountdown: '34:12',
    openInterest: 320000000,
    maxLeverage: 50,
    stepSize: 0.001,
    tickSize: 0.1,
  },
  {
    id: 'ETH-PERP',
    symbol: 'ETH-PERP',
    baseAsset: 'ETH',
    quoteAsset: 'USDC',
    markPrice: 3320.5,
    indexPrice: 3319.8,
    change24h: -1.24,
    high24h: 3410.0,
    low24h: 3280.0,
    volume24h: 740000000,
    fundingRate: 0.00005,
    fundingCountdown: '34:12',
    openInterest: 145000000,
    maxLeverage: 50,
    stepSize: 0.01,
    tickSize: 0.05,
  },
  {
    id: 'SUI-PERP',
    symbol: 'SUI-PERP',
    baseAsset: 'SUI',
    quoteAsset: 'USDC',
    markPrice: 3.15,
    indexPrice: 3.14,
    change24h: 8.42,
    high24h: 3.28,
    low24h: 2.88,
    volume24h: 185000000,
    fundingRate: 0.00015,
    fundingCountdown: '34:12',
    openInterest: 42000000,
    maxLeverage: 20,
    stepSize: 0.1,
    tickSize: 0.001,
  },
];

interface BackpackDashboardProps {
  initialTab?: 'dashboard' | 'markets';
  onNavigate?: (path: string) => void;
}

export const BackpackDashboard: React.FC<BackpackDashboardProps> = ({
  initialTab = 'dashboard',
  onNavigate,
}) => {
  const navigate = useNavigate();
  const location = useLocation();

  const [currentTab, setCurrentTab] = useState<'dashboard' | 'markets' | 'lend' | 'bp'>(() => {
    if (location.pathname === '/markets') return 'markets';
    return initialTab;
  });
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  // Modals state
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [depositOpen, setDepositOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  // User state
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('perps_token'));
  const [username, setUsername] = useState<string | null>(() => localStorage.getItem('perps_username'));
  const [balance, setBalance] = useState<number>(10000);
  const [availableMargin, setAvailableMargin] = useState<number>(9250);
  const [unrealizedPnl, setUnrealizedPnl] = useState<number>(340.5);
  const [markets, setMarkets] = useState<MarketInfo[]>(DEFAULT_MARKETS);

  // Sync tab with route location
  useEffect(() => {
    if (location.pathname === '/markets') {
      setCurrentTab('markets');
    } else if (location.pathname === '/dashboard') {
      setCurrentTab('dashboard');
    } else if (initialTab) {
      setCurrentTab(initialTab);
    }
  }, [location.pathname, initialTab]);

  // Load backend dashboard metrics if available
  const fetchDashboardData = async () => {
    const savedToken = localStorage.getItem('perps_token');
    if (!savedToken) return;
    const [data, err] = await safeApiCall(apiGetDashboard(savedToken));
    if (err) {
      // Backend dashboard route is optional; keep fallback state without throwing unhandled errors
      return;
    }
    if (data) {
      if (data.balance !== undefined) setBalance(parseFloat(data.balance) || 0);
      if (data.availableMargin !== undefined) setAvailableMargin(parseFloat(data.availableMargin) || 0);
      if (data.unrealizedPnl !== undefined) setUnrealizedPnl(parseFloat(data.unrealizedPnl) || 0);
      if (data.markets) setMarkets(mergeMarketCatalog(DEFAULT_MARKETS, data.markets));
    }
  };

  useEffect(() => {
    if (!isAuthenticated()) {
      if (onNavigate) {
        onNavigate('/');
      } else {
        navigate('/');
      }
    }
  }, [token, onNavigate, navigate]);

  useEffect(() => {
    fetchDashboardData();
  }, [token]);

  const handleLogout = () => {
    localStorage.removeItem('perps_token');
    localStorage.removeItem('perps_username');
    localStorage.removeItem('perps_userId');
    setToken(null);
    setUsername(null);
    if (onNavigate) {
      onNavigate('/');
    } else {
      navigate('/');
    }
  };

  const handleAuthSuccess = (newToken: string, newUsername: string) => {
    setToken(newToken);
    setUsername(newUsername);
    setAuthOpen(false);
    fetchDashboardData();
  };

  const handleDepositSuccess = (newAmount: number) => {
    setBalance((prev) => prev + newAmount);
    setAvailableMargin((prev) => prev + newAmount);
    setDepositOpen(false);
  };

  const handleSelectMarket = (market: MarketInfo | string) => {
    const routeKey = typeof market === 'string' ? market : market.slug || market.symbol;
    if (onNavigate) {
      onNavigate(`/${encodeURIComponent(routeKey)}`);
    } else {
      navigate(`/${encodeURIComponent(routeKey)}`);
    }
  };

  return (
    <div className="min-h-screen bg-[#000000] text-white flex select-none overflow-x-hidden font-sans">
      {/* 1. Left Collapsible Sidebar */}
      <BackpackSidebar
        currentTab={currentTab}
        onSelectTab={(tab) => {
          if (tab === 'dashboard') {
            setCurrentTab('dashboard');
            navigate('/dashboard');
          } else if (tab === 'markets') {
            setCurrentTab('markets');
            navigate('/markets');
          } else {
            setCurrentTab(tab as any);
          }
        }}
        onNavigateToTrade={(symbol) => {
          const target = `/${symbol || 'SOL-PERP'}`;
          if (onNavigate) onNavigate(target);
          else navigate(target);
        }}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
      />

      {/* Main Content Layout */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#000000]">
        {/* 2. Top Header Navigation */}
        <BackpackHeader
          markets={markets}
          onSelectMarket={(m) => handleSelectMarket(m)}
          token={token}
          username={username}
          balance={balance}
          onOpenSignIn={() => {
            setAuthMode('signin');
            setAuthOpen(true);
          }}
          onOpenSignUp={() => {
            setAuthMode('signup');
            setAuthOpen(true);
          }}
          onOpenDeposit={() => setDepositOpen(true)}
          onOpenAdmin={() => setAdminOpen(true)}
          onLogout={handleLogout}
          onNavigateToLanding={() => {
            if (onNavigate) onNavigate('/');
            else navigate('/');
          }}
        />

        {/* 3. Main Body Scroll Area */}
        <main className="flex-1 p-4 sm:p-6 overflow-y-auto">
          <div className="max-w-[1580px] mx-auto flex flex-col xl:flex-row gap-6">
            {/* Left / Center Column (Hero, Trading, Movers, Screener) */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              className="flex-1 flex flex-col gap-6 min-w-0"
            >
              {/* Account Overview Widget (when logged in or user has balance) */}
              {token && (
                <AccountOverviewBanner
                  balance={balance}
                  availableMargin={availableMargin}
                  unrealizedPnl={unrealizedPnl}
                  onOpenDeposit={() => setDepositOpen(true)}
                  onOpenAdmin={() => setAdminOpen(true)}
                  onRefresh={fetchDashboardData}
                />
              )}

              {/* View 1: Main Dashboard (Matches Backpack Home screenshot) */}
              {currentTab === 'dashboard' && (
                <>
                  {/* Hero Card with Comparative Multi-line Chart & News Story */}
                  <HeroMarketCard />

                  {/* Weekend Trading Section */}
                  <WeekendTradingSection onSelectMarket={handleSelectMarket} />

                  {/* Movers Section (Gainers / Losers with AreaSparklines) */}
                  <MoversSection onSelectMarket={handleSelectMarket} />

                  {/* Quick Markets Table at bottom of Dashboard */}
                  <div className="pt-2">
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                        Markets Overview
                      </h2>
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentTab('markets');
                          navigate('/markets');
                        }}
                        className="text-xs text-[#8e8e8e] hover:text-white transition-colors font-medium cursor-pointer"
                      >
                        View all markets →
                      </button>
                    </div>
                    <MarketsTable
                      markets={markets}
                      onSelectMarket={(m) => handleSelectMarket(m)}
                    />
                  </div>
                </>
              )}

              {/* View 2: Dedicated Full Markets Screener Page (/markets) */}
              {currentTab === 'markets' && (
                <div className="flex flex-col gap-6">
                  <div>
                    <h1 className="text-2xl font-bold tracking-tight text-white">Markets</h1>
                    <p className="text-xs text-[#8e8e8e] mt-1">
                      Browse crypto perpetuals, spot markets, and TradFi instruments with deep liquidity.
                    </p>
                  </div>

                  {/* Movers on Markets page as well */}
                  <MoversSection onSelectMarket={handleSelectMarket} />

                  {/* Comprehensive Markets Table */}
                  <MarketsTable
                    markets={markets}
                    onSelectMarket={(m) => handleSelectMarket(m)}
                  />
                </div>
              )}

              {/* View 3: Lend / BP placeholders */}
              {(currentTab === 'lend' || currentTab === 'bp') && (
                <div className="rounded-2xl border border-white/10 bg-[#121318] p-12 text-center">
                  <h2 className="text-xl font-bold capitalize text-white">{currentTab} Protocol</h2>
                  <p className="text-sm text-[#8e8e8e] mt-2 max-w-md mx-auto">
                    Deposit collateral, earn native yield, and manage your Backpack ecosystem rewards.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentTab('dashboard');
                      navigate('/dashboard');
                    }}
                    className="mt-6 px-4 py-2 rounded-full bg-white text-black font-semibold text-xs cursor-pointer"
                  >
                    Back to Dashboard
                  </button>
                </div>
              )}
            </motion.div>

            {/* Right Column: Macro Calendar + Market News */}
            <div className="w-full xl:w-80 flex-shrink-0">
              <BackpackRightSidebar />
            </div>
          </div>
        </main>
      </div>

      {/* Global Modals */}
      <AuthModal
        isOpen={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />

      <OnrampModal
        isOpen={depositOpen}
        token={token}
        onClose={() => setDepositOpen(false)}
        onDepositSuccess={handleDepositSuccess}
        onOpenAuth={() => {
          setDepositOpen(false);
          setAuthOpen(true);
        }}
      />

      <AdminModal
        isOpen={adminOpen}
        onClose={() => setAdminOpen(false)}
      />
    </div>
  );
};
