import { notify } from "./ui/interactions";
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import {
  computeHyperliquidRisk,
  mapEnginePositionToPosition,
  type MarketInfo,
  type Position,
  type Trade,
  type UserBalance,
  type UserSession,
} from '../types/exchange';
import { Header } from './Header';
import { Chart } from './Chart';
import { OrderBook } from './OrderBook';
import { OrderForm, type SubmittedOrderOutcome } from './OrderForm';
import { PositionsTable } from './PositionsTable';
import { AuthModal } from './AuthModal';
import { OnrampModal } from './OnrampModal';
import { AdminModal } from './AdminModal';
import { useAdminAccess } from '../hooks/useAdminAccess';
import {
  clearPrivateExchangeState,
  logoutAndClearExchangeState,
  mergeLiveMarkets,
  useAccountQuery,
  useCreateOrderMutation,
  useInsuranceFundQuery,
  useLiquidationsQuery,
  useMarketsQuery,
  useMarketTradesQuery,
} from '../hooks/useExchangeQueries';
import { decodeJwt, isAuthenticated } from '../services/api';
import { updateMarketSocketAuth, useMarketStore } from '../stores/marketStore';
import { ShieldAlert } from 'lucide-react';

interface TradingTerminalProps {
  onBackToLanding: () => void;
  marketSlug?: string;
  onNavigate?: (path: string) => void;
}

const EMPTY_TRADES: Trade[] = [];

function resolveInitialAuth(): {
  token: string | null;
  userId: string | null;
  username: string | null;
} {
  const authed = isAuthenticated();
  const token = authed ? localStorage.getItem('perps_token') : null;
  const username = authed ? localStorage.getItem('perps_username') : null;
  const decoded = token ? decodeJwt(token) : null;
  const userId = authed
    ? localStorage.getItem('perps_userId') || decoded?.userId || null
    : null;
  return { token, userId, username };
}

export const TradingTerminal: React.FC<TradingTerminalProps> = ({
  onBackToLanding,
  marketSlug,
  onNavigate,
}) => {
  const qc = useQueryClient();
  const [authInfo, setAuthInfo] = useState(resolveInitialAuth);
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'signup'>('signin');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [depositModalOpen, setDepositModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);

  const { isAdmin } = useAdminAccess(authInfo.token);
  const marketsQuery = useMarketsQuery();
  const insuranceFundQuery = useInsuranceFundQuery();
  const accountQuery = useAccountQuery(authInfo.token);
  const liquidationsQuery = useLiquidationsQuery(authInfo.token, 50);
  const createOrderMutation = useCreateOrderMutation(authInfo.token);

  const {
    isWsConnected,
    marketStatsBySymbol,
    selectedPrice,
    openOrders,
    setActiveSymbol,
    setWatchedSymbols,
    setSelectedPrice,
    addOpenOrder,
    removeOpenOrder,
  } = useMarketStore(
    useShallow((state) => ({
      isWsConnected: state.isWsConnected,
      marketStatsBySymbol: state.marketStatsBySymbol,
      selectedPrice: state.selectedPrice,
      openOrders: state.openOrders,
      setActiveSymbol: state.setActiveSymbol,
      setWatchedSymbols: state.setWatchedSymbols,
      setSelectedPrice: state.setSelectedPrice,
      addOpenOrder: state.addOpenOrder,
      removeOpenOrder: state.removeOpenOrder,
    }))
  );

  useEffect(() => {
    if (!isAdmin && adminModalOpen) {
      setAdminModalOpen(false);
    }
  }, [isAdmin, adminModalOpen]);

  const catalogMarkets = marketsQuery.data ?? [];
  const marketsLoaded = !marketsQuery.isPending;

  const markets = useMemo(
    () => mergeLiveMarkets(catalogMarkets, marketStatsBySymbol, nowMs),
    [catalogMarkets, marketStatsBySymbol, nowMs]
  );

  const marketsById = useMemo(() => {
    const map: Record<string, MarketInfo> = {};
    for (const m of markets) {
      map[m.id] = m;
    }
    return map;
  }, [markets]);

  const currentMarket = useMemo(() => {
    if (markets.length === 0) return null;
    if (marketSlug) {
      const needle = marketSlug.toLowerCase();
      const matched = markets.find(
        (m) =>
          m.slug?.toLowerCase() === needle ||
          m.id.toLowerCase() === needle ||
          m.symbol.toLowerCase() === needle ||
          m.baseAsset.toLowerCase() === needle
      );
      if (matched) return matched;
    }
    if (selectedMarketId) {
      const selected = markets.find((m) => m.id === selectedMarketId);
      if (selected) return selected;
    }
    return markets[0] ?? null;
  }, [markets, marketSlug, selectedMarketId]);

  const activeSymbol = currentMarket?.symbol ?? null;
  const activeMarketId = currentMarket?.id ?? null;
  const marketTradesQuery = useMarketTradesQuery(activeMarketId, 50);
  const hydrateTrades = useMarketStore((state) => state.hydrateTrades);

  useEffect(() => {
    if (activeSymbol && marketTradesQuery.data && marketTradesQuery.data.length > 0) {
      hydrateTrades(activeSymbol, marketTradesQuery.data);
    }
  }, [activeSymbol, marketTradesQuery.data, hydrateTrades]);

  const orderbook = useMarketStore((state) =>
    activeSymbol ? state.orderbookBySymbol[activeSymbol] ?? null : null
  );
  const trades = useMarketStore((state) =>
    activeSymbol ? state.tradesBySymbol[activeSymbol] ?? EMPTY_TRADES : EMPTY_TRADES
  );

  const availableMargin =
    parseFloat(accountQuery.data?.account.availableBalance ?? '0') || 0;
  const lockedMargin =
    parseFloat(accountQuery.data?.account.lockedBalance ?? '0') || 0;
  const totalBalance = availableMargin + lockedMargin;

  const session: UserSession = useMemo(
    () => ({
      token: authInfo.token,
      userId: accountQuery.data?.account.userId ?? authInfo.userId,
      username: authInfo.username,
      balance: totalBalance,
      availableMargin,
      lockedMargin,
    }),
    [authInfo, accountQuery.data?.account.userId, totalBalance, availableMargin, lockedMargin]
  );

  const balances: UserBalance[] = useMemo(
    () => [
      {
        currency: 'USDC',
        total: totalBalance,
        available: availableMargin,
        locked: lockedMargin,
      },
    ],
    [totalBalance, availableMargin, lockedMargin]
  );

  const positions: Position[] = useMemo(() => {
    const raw = accountQuery.data?.account.positions ?? [];
    return raw.map((pos) => {
      const stats = marketStatsBySymbol[pos.symbol] ?? marketStatsBySymbol[pos.marketId];
      const maxLev =
        marketsById[pos.marketId]?.maxLeverage || stats?.maxLeverage || 50;
      const mapped = mapEnginePositionToPosition(pos, maxLev);
      const liveMark = stats?.markPrice;
      if (liveMark !== null && liveMark !== undefined && liveMark > 0) {
        const pnl =
          mapped.side === 'long'
            ? (liveMark - mapped.entryPrice) * mapped.size
            : (mapped.entryPrice - liveMark) * mapped.size;
        const pnlPercent = mapped.margin > 0 ? (pnl / mapped.margin) * 100 : 0;
        const risk = computeHyperliquidRisk({
          side: mapped.side,
          qty: mapped.size,
          entryPrice: mapped.entryPrice,
          isolatedMargin: mapped.margin,
          markPrice: liveMark,
          maxLeverage: maxLev,
        });
        return {
          ...mapped,
          markPrice: liveMark,
          pnl,
          pnlPercent,
          liquidationPrice: risk.liquidationPrice,
          bankruptcyPrice: risk.bankruptcyPrice,
        };
      }
      return mapped;
    });
  }, [accountQuery.data, marketStatsBySymbol, marketsById]);

  const insuranceFund = insuranceFundQuery.data ?? null;
  const liquidations = liquidationsQuery.data ?? [];

  const openAuthModal = useCallback(
    (mode: 'signin' | 'signup' = 'signin', notice: string | null = null) => {
      setAuthModalMode(mode);
      setAuthNotice(notice);
      setAuthModalOpen(true);
    },
    []
  );

  const clearAuthState = useCallback(() => {
    setAuthInfo({ token: null, userId: null, username: null });
    setDepositModalOpen(false);
    setAdminModalOpen(false);
    clearPrivateExchangeState(qc);
  }, [qc]);

  // Keep funding countdown ticking smoothly
  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Update active market & watched depth subscriptions on the persistent store socket
  const watchedSymbolsKey = catalogMarkets.map((m) => m.symbol).join('|');
  useEffect(() => {
    setWatchedSymbols(watchedSymbolsKey ? watchedSymbolsKey.split('|') : []);
    setActiveSymbol(activeSymbol);
  }, [activeSymbol, watchedSymbolsKey, setWatchedSymbols, setActiveSymbol]);

  // Clear active symbol when unmounting terminal so dashboard stops streaming trades
  useEffect(() => {
    return () => {
      useMarketStore.getState().setActiveSymbol(null);
    };
  }, []);

  // Sync session in place when storage changes or JWT expires
  useEffect(() => {
    const syncAuth = () => {
      if (!isAuthenticated()) {
        clearAuthState();
        return;
      }
      const next = resolveInitialAuth();
      setAuthInfo(next);
      updateMarketSocketAuth(next.token);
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

  const loadRiskAndPositions = useCallback(async () => {
    const token = isAuthenticated() ? localStorage.getItem('perps_token') : null;
    await Promise.all([
      insuranceFundQuery.refetch(),
      ...(token ? [accountQuery.refetch(), liquidationsQuery.refetch()] : []),
    ]);
  }, [insuranceFundQuery, accountQuery, liquidationsQuery]);

  const handleSelectMarket = (m: MarketInfo) => {
    setSelectedMarketId(m.id);
    if (onNavigate && m.slug) {
      onNavigate(`/${encodeURIComponent(m.slug)}`);
    }
  };

  const handleAuthSuccess = (token: string, username: string, userId?: string) => {
    localStorage.setItem('perps_token', token);
    localStorage.setItem('perps_username', username);
    if (userId) localStorage.setItem('perps_userId', userId);
    const decoded = decodeJwt(token);
    setAuthInfo({
      token,
      userId: userId ?? decoded?.userId ?? null,
      username,
    });
    setAuthModalOpen(false);
    setAuthNotice(null);
    updateMarketSocketAuth(token);
  };

  const handleLogout = () => {
    logoutAndClearExchangeState(qc);
    setAuthInfo({ token: null, userId: null, username: null });
    setDepositModalOpen(false);
    setAdminModalOpen(false);
    if (onNavigate) {
      onNavigate('/');
    } else {
      onBackToLanding();
    }
  };

  const handleOpenDeposit = useCallback(() => {
    if (!authInfo.token || !isAuthenticated()) {
      openAuthModal('signin', 'Sign in to deposit collateral.');
      return;
    }
    setDepositModalOpen(true);
  }, [authInfo.token, openAuthModal]);

  const handleDepositSuccess = () => {
    // Cache invalidation in useOnrampMutation updates balances automatically.
  };

  const handleOrderSuccess = (outcome: SubmittedOrderOutcome) => {
    if (outcome.status === 'Open' || outcome.status === 'PartiallyFilled') {
      addOpenOrder({
        id: outcome.id,
        marketId: outcome.marketId,
        symbol: outcome.symbol,
        type: outcome.type,
        timeInForce: outcome.timeInForce,
        side: outcome.side,
        price: outcome.price,
        qty: outcome.qty,
        filledQty: outcome.filledQty,
        status: outcome.status === 'PartiallyFilled' ? 'PartiallyFilled' : 'Open',
        timestamp: outcome.timestamp,
      });
    }
  };

  const handleCancelOrder = (orderId: string) => {
    removeOpenOrder(orderId);
  };

  const handleClosePosition = async (pos: Position) => {
    const token =
      authInfo.token || (isAuthenticated() ? localStorage.getItem('perps_token') : null);
    if (!token) {
      openAuthModal('signin', 'Sign in to close positions.');
      return;
    }
    const maxLev = marketsById[pos.marketId]?.maxLeverage || 50;
    const clampedLev = Math.min(Math.max(1, Math.round(pos.leverage)), maxLev);
    const res = await createOrderMutation.mutateAsync({
      params: {
        marketId: pos.marketId,
        orderType: 'market',
        time_in_force: 'ioc',
        side: pos.side === 'long' ? 'sell' : 'buy',
        qty: String(pos.size),
        leverage: String(clampedLev),
      },
    });

    if (res.message === 'Order did not complete') {
      throw new Error('No resting liquidity within ±2.5% mark price bound to close position.');
    }

    notify(res.message || 'Close order submitted', 'success');
  };

  const activePosition = useMemo(
    () =>
      currentMarket
        ? positions.find((p) => p.marketId === currentMarket.id) ?? null
        : null,
    [currentMarket, positions]
  );

  return (
    <div className="terminal-shell flex flex-col min-h-screen md:h-screen w-screen bg-[#0a0b0e] text-white md:overflow-hidden font-sans">
      <Header
        currentMarket={currentMarket}
        availableMarkets={markets}
        onSelectMarket={handleSelectMarket}
        userSession={session}
        isAdmin={isAdmin}
        onOpenAuth={() => openAuthModal('signin')}
        onOpenSignUp={() => openAuthModal('signup')}
        onOpenDeposit={handleOpenDeposit}
        onOpenAdmin={() => setAdminModalOpen(true)}
        onOpenProfile={onNavigate ? () => onNavigate('/profile') : undefined}
        onLogout={handleLogout}
        onBackToLanding={onBackToLanding}
        onOpenDashboard={onNavigate ? () => onNavigate('/dashboard') : undefined}
        isWsConnected={isWsConnected}
        oracleHealthy={orderbook?.isOracleHealthy ?? currentMarket?.isOracleHealthy}
      />

      {marketsLoaded && markets.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="max-w-md rounded-2xl border border-white/10 bg-[#161616] p-8 space-y-4">
            <div className="w-12 h-12 rounded-xl bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold">No Markets Initialized Yet</h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {isAdmin
                ? 'The database returned zero perpetual markets. Create a market with weighted Binance and Backpack spot feeds via Market Control to start trading.'
                : 'No perpetual markets are available yet. Please check back once an administrator initializes a market.'}
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setAdminModalOpen(true)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Open Market Control
                </button>
              )}
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('/dashboard')}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white cursor-pointer"
                >
                  Back to Dashboard
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col md:flex-row md:overflow-hidden min-h-0">
          {/* Left: Chart & Positions/Risk */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            <div className="flex-1 min-h-[280px]">
              <Chart
                market={currentMarket}
                trades={trades}
                activePosition={activePosition}
              />
            </div>
            <div className="h-72 md:h-64 min-h-[210px]">
              <PositionsTable
                positions={positions}
                openOrders={openOrders}
                liquidations={liquidations}
                insuranceFund={insuranceFund}
                balances={balances}
                recentTrades={trades}
                marketsById={marketsById}
                token={session.token}
                onCancelOrder={handleCancelOrder}
                onClosePosition={handleClosePosition}
                onRefreshRisk={() => void loadRiskAndPositions()}
                onOpenDeposit={handleOpenDeposit}
                onOpenAuth={() => openAuthModal('signin')}
              />
            </div>
          </div>

          {/* Center-Right: Order Book & Live Trades */}
          <div className="w-full md:w-64 lg:w-72 h-80 md:h-full flex-shrink-0">
            <OrderBook
              orderbook={orderbook}
              trades={trades}
              market={currentMarket}
              isWsConnected={isWsConnected}
              onSelectPrice={(p) => setSelectedPrice(p)}
            />
          </div>

          {/* Right: Order Form */}
          <div className="w-full md:w-72 lg:w-80 h-auto md:h-full flex-shrink-0">
            <OrderForm
              market={currentMarket}
              userSession={session}
              openPosition={activePosition}
              marketDataConnected={isWsConnected}
              isOracleHealthy={orderbook?.isOracleHealthy ?? currentMarket?.isOracleHealthy}
              selectedPrice={selectedPrice}
              onOpenAuth={() => openAuthModal('signin')}
              onOpenDeposit={handleOpenDeposit}
              onOrderSuccess={handleOrderSuccess}
            />
          </div>
        </div>
      )}

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthNotice(null);
        }}
        onAuthSuccess={handleAuthSuccess}
        notice={authNotice}
        initialMode={authModalMode}
      />

      <OnrampModal
        isOpen={depositModalOpen}
        token={session.token}
        onClose={() => setDepositModalOpen(false)}
        onDepositSuccess={handleDepositSuccess}
        onOpenAuth={() => {
          setDepositModalOpen(false);
          openAuthModal('signin', 'Sign in to deposit collateral.');
        }}
      />

      {isAdmin && (
        <AdminModal
          isOpen={adminModalOpen}
          onClose={() => setAdminModalOpen(false)}
          onMarketMutated={() => {
            void marketsQuery.refetch();
            void loadRiskAndPositions();
          }}
        />
      )}
    </div>
  );
};
