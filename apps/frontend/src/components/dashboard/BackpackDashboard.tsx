import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { MarketCards } from './MarketCards';
import { MatrixFooter, AssetSwap } from '../ui/interactions';
import { BackpackSidebar } from './BackpackSidebar';
import { BackpackHeader } from './BackpackHeader';
import { MarketsTable } from './MarketsTable';
import { AccountOverviewBanner } from './AccountOverviewBanner';
import { AuthModal } from '../AuthModal';
import { OnrampModal } from '../OnrampModal';
import { AdminModal } from '../AdminModal';
import { useAdminAccess } from '../../hooks/useAdminAccess';
import {
  computeHyperliquidRisk,
  formatFundingCountdown,
  formatPrice,
  formatSize,
  formatUsd,
  mapEnginePositionToPosition,
  mergeMarketCatalog,
  type InsuranceFundSnapshot,
  type LiquidationRecord,
  type MarketInfo,
  type Position,
  type UserSnapshotEvent,
} from '../../types/exchange';
import { motion } from 'framer-motion';
import {
  apiCreateOrder,
  apiGetMarkets,
  apiGetInsuranceFund,
  apiGetLiquidations,
  apiGetAccount,
  isAuthenticated,
  safeApiCall,
} from '../../services/api';
import { MarketDataClient } from '../../services/websocket';
import { AlertTriangle, Layers, RefreshCw, ShieldCheck } from 'lucide-react';

interface BackpackDashboardProps {
  initialTab?: 'dashboard' | 'markets' | 'risk';
  onNavigate?: (path: string) => void;
}

export const BackpackDashboard: React.FC<BackpackDashboardProps> = ({
  initialTab = 'dashboard',
  onNavigate,
}) => {
  const navigate = useNavigate();
  const location = useLocation();

  const [currentTab, setCurrentTab] = useState<'dashboard' | 'markets' | 'risk'>(() => {
    if (location.pathname === '/markets') return 'markets';
    return initialTab;
  });
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [depositOpen, setDepositOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  const [token, setToken] = useState<string | null>(() =>
    isAuthenticated() ? localStorage.getItem('perps_token') : null
  );
  const [username, setUsername] = useState<string | null>(() =>
    isAuthenticated() ? localStorage.getItem('perps_username') : null
  );
  const [balance, setBalance] = useState<number>(0);
  const [availableMargin, setAvailableMargin] = useState<number>(0);
  const [lockedMargin, setLockedMargin] = useState<number>(0);
  const [markets, setMarkets] = useState<MarketInfo[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [insuranceFund, setInsuranceFund] = useState<InsuranceFundSnapshot | null>(null);
  const [liquidations, setLiquidations] = useState<LiquidationRecord[]>([]);
  const [isWsConnected, setIsWsConnected] = useState(false);
  const [closingPosId, setClosingPosId] = useState<string | null>(null);
  const [riskError, setRiskError] = useState<string | null>(null);
  const { isAdmin } = useAdminAccess(token);

  useEffect(() => {
    if (!isAdmin && adminOpen) {
      setAdminOpen(false);
    }
  }, [isAdmin, adminOpen]);

  const clientRef = useRef<MarketDataClient | null>(null);
  const accountRevision = useRef(0);
  const marketsRef = useRef<MarketInfo[]>([]);

  useEffect(() => {
    marketsRef.current = markets;
  }, [markets]);

  useEffect(() => {
    if (location.pathname === '/markets') {
      setCurrentTab('markets');
    } else if (location.pathname === '/dashboard') {
      setCurrentTab(initialTab);
    } else if (initialTab) {
      setCurrentTab(initialTab);
    }
  }, [location.pathname, initialTab]);

  const unrealizedPnl = useMemo(
    () => positions.reduce((sum, p) => sum + p.pnl, 0),
    [positions]
  );

  const applyAccountSnapshot = useCallback((snapshot: UserSnapshotEvent) => {
    accountRevision.current += 1;
    const available = parseFloat(snapshot.availableBalance) || 0;
    const locked = parseFloat(snapshot.lockedBalance) || 0;
    setAvailableMargin(available);
    setLockedMargin(locked);
    setBalance(available + locked);
    setPositions(
      snapshot.positions.map((pos) =>
        mapEnginePositionToPosition(
          pos,
          marketsRef.current.find((m) => m.id === pos.marketId)?.maxLeverage || 50
        )
      )
    );
  }, []);

  const openAuth = useCallback(
    (mode: 'signin' | 'signup' = 'signin', notice: string | null = null) => {
      setAuthMode(mode);
      setAuthNotice(notice);
      setAuthOpen(true);
    },
    []
  );

  const clearAuthState = useCallback(() => {
    accountRevision.current += 1;
    setToken(null);
    setUsername(null);
    setBalance(0);
    setAvailableMargin(0);
    setLockedMargin(0);
    setPositions([]);
    setLiquidations([]);
    setDepositOpen(false);
    setAdminOpen(false);
    clientRef.current?.setAuthToken(null);
  }, []);

  const fetchDashboardData = useCallback(async () => {
    const savedToken = isAuthenticated() ? localStorage.getItem('perps_token') : null;

    const [marketsRes, ifRes] = await Promise.all([
      safeApiCall(apiGetMarkets()),
      safeApiCall(apiGetInsuranceFund()),
    ]);

    const [mktData] = marketsRes;
    if (mktData && Array.isArray(mktData.markets)) {
      setMarkets((prev) => mergeMarketCatalog(prev, mktData.markets!));
    }

    const [ifData] = ifRes;
    if (ifData) {
      setInsuranceFund(ifData.insuranceFund);
    }

    if (!savedToken) return;

    const revision = ++accountRevision.current;
    const [accountRes] = await safeApiCall(apiGetAccount(savedToken));
    if (
      accountRes &&
      accountRevision.current === revision &&
      localStorage.getItem('perps_token') === savedToken
    ) {
      applyAccountSnapshot(accountRes.account);
    }

    const [liqRes] = await safeApiCall(apiGetLiquidations(savedToken, { limit: 50 }));
    if (liqRes && localStorage.getItem('perps_token') === savedToken) {
      setLiquidations(liqRes.liquidations);
    }
  }, [applyAccountSnapshot]);

  useEffect(() => {
    const syncAuth = () => {
      if (!isAuthenticated()) {
        clearAuthState();
        return;
      }
      const nextToken = localStorage.getItem('perps_token');
      const nextUsername = localStorage.getItem('perps_username');
      setToken(nextToken);
      setUsername(nextUsername);
      clientRef.current?.setAuthToken(nextToken);
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'perps_token' || e.key === 'perps_username' || e.key === null) {
        syncAuth();
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('perps:auth-expired', clearAuthState);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('perps:auth-expired', clearAuthState);
    };
  }, [clearAuthState]);

  useEffect(() => {
    void fetchDashboardData();
  }, [token, fetchDashboardData]);

  // Live WS for all market depths + private balance/positions
  useEffect(() => {
    const client = new MarketDataClient();
    clientRef.current = client;

    client.onConnectionChange((connected) => {
      setIsWsConnected(connected);
      if (connected) void fetchDashboardData();
    });

    client.onOrderbook((data) => {
      setMarkets((prev) =>
        prev.map((market) => {
          if (market.id !== data.marketId && market.symbol !== data.symbol) return market;
          const nextMark = data.markPrice ?? market.markPrice;
          const nextHistory =
            nextMark > 0
              ? [...(market.priceHistory ?? []).slice(-23), nextMark]
              : market.priceHistory ?? [];
          return {
            ...market,
            markPrice: nextMark,
            indexPrice: data.indexPrice ?? market.indexPrice,
            lastTradedPrice: data.lastTradedPrice ?? market.lastTradedPrice,
            isOracleHealthy: data.isOracleHealthy ?? market.isOracleHealthy,
            fundingRate: data.fundingRate ?? market.fundingRate,
            fundingPeriodHours: data.fundingPeriodHours ?? market.fundingPeriodHours,
            nextFundingTime: data.nextFundingTime ?? market.nextFundingTime,
            fundingCountdown:
              data.nextFundingTime != null
                ? formatFundingCountdown(data.nextFundingTime)
                : market.fundingCountdown,
            maxLeverage: data.maxLeverage ?? market.maxLeverage,
            priceHistory: nextHistory,
          };
        })
      );

      if (data.markPrice !== null && data.markPrice > 0) {
        const liveMark = data.markPrice;
        setPositions((prev) =>
          prev.map((pos) => {
            if (pos.marketId !== data.marketId && pos.symbol !== data.symbol) return pos;
            const pnl =
              pos.side === 'long'
                ? (liveMark - pos.entryPrice) * pos.size
                : (pos.entryPrice - liveMark) * pos.size;
            const pnlPercent = pos.margin > 0 ? (pnl / pos.margin) * 100 : 0;
            const risk = computeHyperliquidRisk({
              side: pos.side,
              qty: pos.size,
              entryPrice: pos.entryPrice,
              isolatedMargin: pos.margin,
              markPrice: liveMark,
              maxLeverage: data.maxLeverage ?? 50,
            });
            return {
              ...pos,
              markPrice: liveMark,
              pnl,
              pnlPercent,
              liquidationPrice: risk.liquidationPrice,
              bankruptcyPrice: risk.bankruptcyPrice,
            };
          })
        );
      }
    });

    client.onUserSnapshot(applyAccountSnapshot);

    client.connect({
      watchSymbols: marketsRef.current.map((m) => m.symbol),
      token: isAuthenticated() ? localStorage.getItem('perps_token') : null,
    });

    return () => {
      client.disconnect();
    };
  }, []);

  const watchedSymbolsKey = markets.map((m) => m.symbol).join('|');
  useEffect(() => {
    clientRef.current?.setWatchedMarkets(
      watchedSymbolsKey ? watchedSymbolsKey.split('|') : []
    );
  }, [watchedSymbolsKey]);

  // Countdown tick
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setMarkets((prev) =>
        prev.map((m) =>
          m.nextFundingTime != null
            ? { ...m, fundingCountdown: formatFundingCountdown(m.nextFundingTime, now) }
            : m
        )
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleLogout = () => {
    localStorage.removeItem('perps_token');
    localStorage.removeItem('perps_username');
    localStorage.removeItem('perps_userId');
    window.dispatchEvent(new Event('perps:auth-changed'));
    clearAuthState();
    if (onNavigate) onNavigate('/');
    else navigate('/');
  };

  const handleAuthSuccess = (newToken: string, newUsername: string) => {
    setToken(newToken);
    setUsername(newUsername);
    setAuthOpen(false);
    setAuthNotice(null);
    clientRef.current?.setAuthToken(newToken);
    void fetchDashboardData();
  };

  const handleDepositSuccess = () => {
    setDepositOpen(false);
    void fetchDashboardData();
  };

  const handleOpenDeposit = () => {
    if (!token || !isAuthenticated()) {
      openAuth('signin', 'Sign in to deposit collateral.');
      return;
    }
    setDepositOpen(true);
  };

  const handleOpenProfile = () => {
    if (!token || !isAuthenticated()) {
      openAuth('signin', 'Sign in to view your portfolio.');
      return;
    }
    go('/profile');
  };

  const handleSelectMarket = (market: MarketInfo | string) => {
    const routeKey = typeof market === 'string' ? market : market.slug || market.symbol;
    const path = `/${encodeURIComponent(routeKey)}`;
    if (onNavigate) onNavigate(path);
    else navigate(path);
  };

  const handleClosePosition = async (pos: Position) => {
    if (!token || !isAuthenticated()) {
      openAuth('signin', 'Sign in to close positions.');
      return;
    }
    setRiskError(null);
    setClosingPosId(pos.id);
    try {
      const maxLev = markets.find((m) => m.id === pos.marketId)?.maxLeverage || 50;
      const clampedLev = Math.min(Math.max(1, Math.round(pos.leverage)), maxLev);
      const res = await apiCreateOrder(token, {
        marketId: pos.marketId,
        orderType: 'market',
        time_in_force: 'ioc',
        side: pos.side === 'long' ? 'sell' : 'buy',
        qty: String(pos.size),
        leverage: String(clampedLev),
      });
      if (res.message === 'Order did not complete') {
        setRiskError('No resting liquidity within ±2.5% mark price bound to close position.');
      } else {
        await fetchDashboardData();
      }
    } catch (err: any) {
      setRiskError(err?.message || 'Unable to close position.');
    } finally {
      setClosingPosId(null);
    }
  };

  const go = (path: string) => {
    if (onNavigate) onNavigate(path);
    else navigate(path);
  };

  return (
    <div className="min-h-screen bg-[#000000] text-white flex  overflow-x-hidden font-sans">
      <BackpackSidebar
        currentTab={currentTab}
        onSelectTab={(tab) => {
          setCurrentTab(tab);
          if (tab === 'dashboard') navigate('/dashboard');
          else if (tab === 'markets') navigate('/markets');
        }}
        onNavigateToTrade={() => {
          const first = markets[0];
          go(first?.slug ? `/${encodeURIComponent(first.slug)}` : '/trade');
        }}
        onNavigateToProfile={handleOpenProfile}
        onOpenAdmin={() => setAdminOpen(true)}
        isAdmin={isAdmin}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
      />

      <div className="flex-1 flex flex-col min-w-0 bg-[#000000]">
        <BackpackHeader
          markets={markets}
          onSelectMarket={(m) => handleSelectMarket(m)}
          token={token}
          username={username}
          balance={balance}
          isWsConnected={isWsConnected}
          isAdmin={isAdmin}
          onOpenSignIn={() => openAuth('signin')}
          onOpenSignUp={() => openAuth('signup')}
          onOpenDeposit={handleOpenDeposit}
          onOpenAdmin={() => setAdminOpen(true)}
          onOpenProfile={handleOpenProfile}
          onLogout={handleLogout}
          onNavigateToLanding={() => go('/')}
        />

        <main className="dashboard-main flex-1 p-4 sm:p-6 overflow-y-auto">
          <div className="max-w-[1440px] mx-auto flex flex-col gap-6">
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="flex flex-col gap-6 min-w-0"
            >
              <div className="dashboard-welcome"><div><span className="eyebrow muted">YOUR WORKSPACE</span><h1>Good to see you{username ? `, ${username}` : '' }<span className="brand-dot">.</span></h1><p>Your markets. Your positions. Your next move.</p></div><span>{new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date())}</span></div>
              <MarketCards markets={markets} onSelect={handleSelectMarket} onRefresh={fetchDashboardData} />
              {token && (
                <AccountOverviewBanner
                  balance={balance}
                  availableMargin={availableMargin}
                  lockedMargin={lockedMargin}
                  unrealizedPnl={unrealizedPnl}
                  openPositionsCount={positions.length}
                  isAdmin={isAdmin}
                  onOpenDeposit={handleOpenDeposit}
                  onOpenAdmin={() => setAdminOpen(true)}
                  onOpenProfile={handleOpenProfile}
                  onRefresh={() => void fetchDashboardData()}
                />
              )}

              {currentTab === 'dashboard' && (
                <>
                  {/* Open Positions + Insurance Fund Summary Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* Open Positions Preview */}
                    <div className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#161616] p-5 flex flex-col justify-between">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <Layers className="w-4 h-4 text-zinc-400" />
                          <h2 className="text-sm font-bold text-white">Open Positions</h2>
                        </div>

                      </div>

                      {!token ? (
                        <div className="py-6 text-center space-y-2.5">
                          <p className="text-xs text-[#8e8e8e]">
                            Sign in to view your open positions and margin health.
                          </p>
                          <button
                            type="button"
                            onClick={() => openAuth('signin', 'Sign in to view your open positions.')}
                            className="px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
                          >
                            Sign in
                          </button>
                        </div>
                      ) : positions.length === 0 ? (
                        <div className="py-6 text-center text-xs text-[#8e8e8e]">
                          No open positions. Pick a market below to open a position.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left font-mono text-xs">
                            <thead>
                              <tr className="text-[10px] uppercase font-sans text-[#8e8e8e] border-b border-white/10">
                                <th className="py-2 pr-3">Market</th>
                                <th className="pr-3">Side</th>
                                <th className="pr-3">Size</th>
                                <th className="pr-3">Mark</th>
                                <th className="pr-3">Liq</th>
                                <th className="text-right">uPnL</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5">
                              {positions.map((pos) => (
                                <tr
                                  key={pos.id}
                                  onClick={() => {
                                    const m = markets.find((item) => item.id === pos.marketId);
                                    handleSelectMarket(m || pos.symbol);
                                  }}
                                  className="hover:bg-white/[0.03] cursor-pointer"
                                >
                                  <td className="py-2.5 pr-3 font-sans font-semibold text-white">
                                    {pos.symbol}
                                  </td>
                                  <td className="pr-3 uppercase">
                                    <span
                                      className={
                                        pos.side === 'long'
                                          ? 'text-[#00c087]'
                                          : 'text-[#f6465d]'
                                      }
                                    >
                                      {pos.side} {pos.leverage.toFixed(1).replace(/\.0$/, '')}x
                                    </span>
                                  </td>
                                  <td className="pr-3">{formatSize(pos.size)}</td>
                                  <td className="pr-3">${formatPrice(pos.markPrice)}</td>
                                  <td className="pr-3 text-amber-400">
                                    ${formatPrice(pos.liquidationPrice)}
                                  </td>
                                  <td
                                    className={`text-right ${
                                      pos.pnl >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'
                                    }`}
                                  >
                                    {formatUsd(pos.pnl, true)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Insurance Fund Summary */}
                    <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#161616] p-5 flex flex-col justify-between">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-emerald-400" />
                          <h2 className="text-sm font-bold text-white">Insurance Fund</h2>
                        </div>
                        <button
                          type="button"
                          onClick={() => void fetchDashboardData()}
                          className="text-zinc-400 hover:text-white p-1 cursor-pointer"
                          title="Refresh insurance fund"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {!insuranceFund ? (
                        <div className="py-6 text-center text-xs text-[#8e8e8e]">
                          Insurance fund stats unavailable (backend/engine offline).
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                          <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                            <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                              Balance
                            </div>
                            <div className="text-base font-bold text-emerald-400 mt-1">
                              {formatUsd(Number(insuranceFund.balance))}
                            </div>
                          </div>
                          <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                            <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                              High-Water Mark
                            </div>
                            <div className="text-base font-bold text-white mt-1">
                              {formatUsd(Number(insuranceFund.highWaterMark))}
                            </div>
                          </div>
                          <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                            <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                              Fee Inflows
                            </div>
                            <div className="text-xs font-semibold text-zinc-200 mt-1">
                              {formatUsd(Number(insuranceFund.totalTradingFeeInflows))}
                            </div>
                          </div>
                          <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                            <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                              Liq / ADL Counts
                            </div>
                            <div className="text-xs font-semibold text-zinc-200 mt-1">
                              {insuranceFund.liquidationCount} liqs ·{' '}
                              {insuranceFund.adlTriggerCount} ADLs
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Markets Overview */}
                  <div className="pt-1">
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
                      onOpenAdmin={isAdmin ? () => setAdminOpen(true) : undefined}
                      isAdmin={isAdmin}
                    />
                  </div>
                </>
              )}

              {currentTab === 'markets' && (
                <div className="flex flex-col gap-6">
                  <div>
                    <h1 className="text-2xl font-bold tracking-tight text-white">Markets</h1>
                    <p className="text-xs text-[#8e8e8e] mt-1">
                      Discover perpetual markets with live prices, funding rates, and clear leverage limits.
                    </p>
                  </div>
                  <MarketsTable
                    markets={markets}
                    onSelectMarket={(m) => handleSelectMarket(m)}
                    onOpenAdmin={isAdmin ? () => setAdminOpen(true) : undefined}
                    isAdmin={isAdmin}
                  />
                </div>
              )}

              {currentTab === 'risk' && (
                <div className="flex flex-col gap-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h1 className="text-2xl font-bold tracking-tight text-white">
                        Risk, Insurance Fund &amp; Liquidations
                      </h1>
                      <p className="text-xs text-[#8e8e8e] mt-1">
                        Monitor your positions, margin health, and liquidation history.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void fetchDashboardData()}
                      className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Refresh
                    </button>
                  </div>

                  {riskError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300"
                    >
                      {riskError}
                    </div>
                  )}

                  {/* Insurance Fund Detail */}
                  <div className="rounded-2xl border border-white/10 bg-[#161616] p-5">
                    <h2 className="text-sm font-bold text-white mb-4 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      Global Insurance Fund
                    </h2>
                    {!insuranceFund ? (
                      <p className="text-xs text-[#8e8e8e]">Insurance fund data unavailable.</p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
                        <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                          <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                            Balance
                          </div>
                          <div className="text-base font-bold text-emerald-400 mt-1">
                            {formatUsd(Number(insuranceFund.balance))}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                          <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                            High-Water Mark
                          </div>
                          <div className="text-base font-bold text-white mt-1">
                            {formatUsd(Number(insuranceFund.highWaterMark))}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                          <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                            ADL Floor
                          </div>
                          <div className="text-base font-bold text-amber-400 mt-1">
                            {(Number(insuranceFund.adlThresholdRatio) * 100).toFixed(0)}% HWM
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                          <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                            Backstop Vault Positions
                          </div>
                          <div className="text-base font-bold text-white mt-1">
                            {insuranceFund.vaultPositionCount}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                          <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                            Trading Fee Inflows
                          </div>
                          <div className="text-sm font-semibold text-white mt-1">
                            {formatUsd(Number(insuranceFund.totalTradingFeeInflows))}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                          <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                            Liquidation Fees
                          </div>
                          <div className="text-sm font-semibold text-white mt-1">
                            {formatUsd(Number(insuranceFund.totalLiquidationFees))}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                          <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                            Bankruptcy Surpluses
                          </div>
                          <div className="text-sm font-semibold text-emerald-300 mt-1">
                            {formatUsd(Number(insuranceFund.totalBankruptcySurpluses))}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#1b1b1b] border border-white/5 p-3">
                          <div className="text-[10px] text-[#8e8e8e] font-sans uppercase">
                            Bad Debt Paid / ADL Offset
                          </div>
                          <div className="text-sm font-semibold text-red-400 mt-1">
                            {formatUsd(Number(insuranceFund.totalBadDebtPaid))} /{' '}
                            {formatUsd(Number(insuranceFund.totalAdlOffset))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Open Positions */}
                  <div className="rounded-2xl border border-white/10 bg-[#161616] p-5">
                    <h2 className="text-sm font-bold text-white mb-3">
                      Open Positions ({positions.length})
                    </h2>
                    {!token ? (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-[#8e8e8e]">
                          Sign in to view and manage your open positions.
                        </p>
                        <button
                          type="button"
                          onClick={() => openAuth('signin', 'Sign in to view and manage your open positions.')}
                          className="px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
                        >
                          Sign in
                        </button>
                      </div>
                    ) : positions.length === 0 ? (
                      <p className="text-xs text-[#8e8e8e]">No open positions.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left font-mono text-xs">
                          <thead>
                            <tr className="text-[10px] uppercase font-sans text-[#8e8e8e] border-b border-white/10">
                              <th className="py-2 pr-3">Market</th>
                              <th className="pr-3">Side</th>
                              <th className="pr-3">Size</th>
                              <th className="pr-3">Entry</th>
                              <th className="pr-3">Mark</th>
                              <th className="pr-3">Est. Liq</th>
                              <th className="pr-3">Margin</th>
                              <th className="pr-3">uPnL</th>
                              <th className="text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {positions.map((pos) => (
                              <tr key={pos.id}>
                                <td className="py-2.5 pr-3 font-sans font-semibold text-white">
                                  {pos.symbol}
                                </td>
                                <td className="pr-3 uppercase">
                                  <span
                                    className={
                                      pos.side === 'long' ? 'text-[#00c087]' : 'text-[#f6465d]'
                                    }
                                  >
                                    {pos.side} {pos.leverage.toFixed(1).replace(/\.0$/, '')}x
                                  </span>
                                </td>
                                <td className="pr-3">{formatSize(pos.size)}</td>
                                <td className="pr-3">${formatPrice(pos.entryPrice)}</td>
                                <td className="pr-3">${formatPrice(pos.markPrice)}</td>
                                <td className="pr-3 text-amber-400">
                                  ${formatPrice(pos.liquidationPrice)}
                                </td>
                                <td className="pr-3">{formatUsd(pos.margin)}</td>
                                <td
                                  className={`pr-3 ${
                                    pos.pnl >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'
                                  }`}
                                >
                                  {formatUsd(pos.pnl, true)}
                                </td>
                                <td className="text-right">
                                  <button
                                    type="button"
                                    disabled={closingPosId === pos.id}
                                    onClick={() => void handleClosePosition(pos)}
                                    className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-sans font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    {closingPosId === pos.id ? 'Closing...' : 'Close Market'}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Liquidations History */}
                  <div className="rounded-2xl border border-white/10 bg-[#161616] p-5">
                    <h2 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                      Your Liquidation &amp; ADL History ({liquidations.length})
                    </h2>
                    {!token ? (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-[#8e8e8e]">
                          Sign in to view your liquidation and ADL history.
                        </p>
                        <button
                          type="button"
                          onClick={() => openAuth('signin', 'Sign in to view your liquidation history.')}
                          className="px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
                        >
                          Sign in
                        </button>
                      </div>
                    ) : liquidations.length === 0 ? (
                      <p className="text-xs text-[#8e8e8e]">
                        No liquidation or ADL events recorded for your account.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left font-mono text-xs">
                          <thead>
                            <tr className="text-[10px] uppercase font-sans text-[#8e8e8e] border-b border-white/10">
                              <th className="py-2 pr-3">Time</th>
                              <th className="pr-3">Market</th>
                              <th className="pr-3">Side</th>
                              <th className="pr-3">Qty</th>
                              <th className="pr-3">Mark / Liq</th>
                              <th className="pr-3">Book / Vault / ADL</th>
                              <th className="pr-3">Fee / Bad Debt</th>
                              <th>Reason</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {liquidations.map((liq) => (
                              <tr key={liq.id}>
                                <td className="py-2.5 pr-3 text-zinc-400">
                                  {new Date(liq.timestamp).toLocaleString()}
                                </td>
                                <td className="pr-3 font-sans font-semibold text-white">
                                  {liq.symbol}
                                </td>
                                <td className="pr-3 uppercase">{liq.side}</td>
                                <td className="pr-3">{liq.qty}</td>
                                <td className="pr-3">
                                  ${formatPrice(Number(liq.markPrice))} / $
                                  {formatPrice(Number(liq.liquidationPrice))}
                                </td>
                                <td className="pr-3">
                                  {liq.bookFilledQty} / {liq.backstopQty} / {liq.adlQty}
                                </td>
                                <td className="pr-3">
                                  ${Number(liq.liquidationFee).toFixed(2)} /{' '}
                                  <span className="text-red-400">
                                    ${Number(liq.badDebt).toFixed(2)}
                                  </span>
                                </td>
                                <td className="text-zinc-400">{liq.reason}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          </div>
          <div className="mt-6 grid grid-cols-1 lg:grid-cols-3 gap-4"><AssetSwap markets={markets} onTrade={handleSelectMarket} /><div className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#161616] p-6 flex flex-col justify-center"><span className="eyebrow green">TRADE WITH INTENTION</span><h2 className="text-2xl tracking-tight mt-3 mb-2">A clear view of every position.</h2><p className="text-xs text-zinc-400 leading-relaxed">Keep an eye on margin, funding, and liquidation prices before making your next move.</p></div></div><MatrixFooter/>
        </main>
      </div>

      <AuthModal
        isOpen={authOpen}
        onClose={() => {
          setAuthOpen(false);
          setAuthNotice(null);
        }}
        onAuthSuccess={handleAuthSuccess}
        notice={authNotice}
        initialMode={authMode}
      />

      <OnrampModal
        isOpen={depositOpen}
        token={token}
        onClose={() => setDepositOpen(false)}
        onDepositSuccess={handleDepositSuccess}
        onOpenAuth={() => {
          setDepositOpen(false);
          openAuth('signin', 'Sign in to deposit collateral.');
        }}
      />

      {isAdmin && (
        <AdminModal
          isOpen={adminOpen}
          onClose={() => setAdminOpen(false)}
          onMarketMutated={() => void fetchDashboardData()}
        />
      )}
    </div>
  );
};
