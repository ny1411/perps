import { notify } from "./ui/interactions";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeHyperliquidRisk,
  formatFundingCountdown,
  mapEnginePositionToPosition,
  mergeMarketCatalog,
  type InsuranceFundSnapshot,
  type LiquidationRecord,
  type MarketInfo,
  type OpenOrder,
  type OrderbookSnapshot,
  type Position,
  type Trade,
  type UserBalance,
  type UserSession,
  type UserSnapshotEvent,
} from '../types/exchange';
import { MarketDataClient } from '../services/websocket';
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
  apiCreateOrder,
  apiGetMarkets,
  apiGetInsuranceFund,
  apiGetLiquidations,
  apiGetAccount,
  decodeJwt,
  isAuthenticated,
} from '../services/api';
import { ShieldAlert } from 'lucide-react';

interface TradingTerminalProps {
  onBackToLanding: () => void;
  marketSlug?: string;
  onNavigate?: (path: string) => void;
}

export const TradingTerminal: React.FC<TradingTerminalProps> = ({
  onBackToLanding,
  marketSlug,
  onNavigate,
}) => {
  const [markets, setMarkets] = useState<MarketInfo[]>([]);
  const [marketsLoaded, setMarketsLoaded] = useState(false);
  const [currentMarket, setCurrentMarket] = useState<MarketInfo | null>(null);
  const [orderbook, setOrderbook] = useState<OrderbookSnapshot | null>(null);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [selectedPrice, setSelectedPrice] = useState<number | null>(null);

  const [session, setSession] = useState<UserSession>(() => {
    const authed = isAuthenticated();
    const token = authed ? localStorage.getItem('perps_token') : null;
    const username = authed ? localStorage.getItem('perps_username') : null;
    const decoded = token ? decodeJwt(token) : null;
    const userId = authed ? (localStorage.getItem('perps_userId') || decoded?.userId || null) : null;
    return {
      token,
      userId,
      username,
      balance: 0,
      availableMargin: 0,
      lockedMargin: 0,
    };
  });

  const [positions, setPositions] = useState<Position[]>([]);
  const [openOrders, setOpenOrders] = useState<OpenOrder[]>([]);
  const [liquidations, setLiquidations] = useState<LiquidationRecord[]>([]);
  const [insuranceFund, setInsuranceFund] = useState<InsuranceFundSnapshot | null>(null);
  const [balances, setBalances] = useState<UserBalance[]>([
    { currency: 'USDC', total: 0, available: 0, locked: 0 },
  ]);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'signup'>('signin');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [depositModalOpen, setDepositModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [isWsConnected, setIsWsConnected] = useState(false);
  const { isAdmin } = useAdminAccess(session.token);

  useEffect(() => {
    if (!isAdmin && adminModalOpen) {
      setAdminModalOpen(false);
    }
  }, [isAdmin, adminModalOpen]);

  const clientRef = useRef<MarketDataClient | null>(null);
  const accountRevision = useRef(0);
  const currentMarketRef = useRef<MarketInfo | null>(null);
  const marketsRef = useRef<MarketInfo[]>([]);

  useEffect(() => {
    currentMarketRef.current = currentMarket;
  }, [currentMarket]);

  useEffect(() => {
    marketsRef.current = markets;
  }, [markets]);

  const marketsById = useMemo(() => {
    const map: Record<string, MarketInfo> = {};
    for (const m of markets) {
      map[m.id] = m;
    }
    return map;
  }, [markets]);

  const applyAccountSnapshot = useCallback((snapshot: UserSnapshotEvent) => {
    accountRevision.current += 1;
    const available = parseFloat(snapshot.availableBalance) || 0;
    const locked = parseFloat(snapshot.lockedBalance) || 0;
    const total = available + locked;

    setSession((prev) => ({
      ...prev,
      userId: snapshot.userId,
      balance: total,
      availableMargin: available,
      lockedMargin: locked,
    }));
    setBalances([
      {
        currency: 'USDC',
        total,
        available,
        locked,
      },
    ]);
    setPositions(
      snapshot.positions.map((pos) =>
        mapEnginePositionToPosition(
          pos,
          marketsRef.current.find((m) => m.id === pos.marketId)?.maxLeverage || 50
        )
      )
    );
  }, []);

  const openAuthModal = useCallback(
    (mode: 'signin' | 'signup' = 'signin', notice: string | null = null) => {
      setAuthModalMode(mode);
      setAuthNotice(notice);
      setAuthModalOpen(true);
    },
    []
  );

  const clearAuthState = useCallback(() => {
    accountRevision.current += 1;
    setSession({
      token: null,
      userId: null,
      username: null,
      balance: 0,
      availableMargin: 0,
      lockedMargin: 0,
    });
    setPositions([]);
    setOpenOrders([]);
    setLiquidations([]);
    setBalances([{ currency: 'USDC', total: 0, available: 0, locked: 0 }]);
    setDepositModalOpen(false);
    setAdminModalOpen(false);
    clientRef.current?.setAuthToken(null);
  }, []);

  const loadRiskAndPositions = useCallback(async () => {
    const token = isAuthenticated() ? localStorage.getItem('perps_token') : null;
    const tasks: Promise<unknown>[] = [
      apiGetInsuranceFund()
        .then((res) => setInsuranceFund(res.insuranceFund))
        .catch(() => {}),
    ];

    if (token) {
      const revision = ++accountRevision.current;
      tasks.push(
        apiGetAccount(token)
          .then((res) => {
            if (accountRevision.current === revision && localStorage.getItem('perps_token') === token) {
              applyAccountSnapshot(res.account);
            }
          })
          .catch(() => {})
      );
      tasks.push(
        apiGetLiquidations(token, { limit: 50 })
          .then((res) => {
            if (localStorage.getItem('perps_token') === token) {
              setLiquidations(res.liquidations);
            }
          })
          .catch(() => {})
      );
    }

    await Promise.all(tasks);
  }, [applyAccountSnapshot]);

  const loadMarkets = useCallback(async () => {
    try {
      const data = await apiGetMarkets();
      if (Array.isArray(data.markets)) {
        setMarkets((prev) => mergeMarketCatalog(prev, data.markets!));
      }
    } catch (error) {
      console.error('Unable to load market catalogue:', error);
    } finally {
      setMarketsLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadMarkets();
    void loadRiskAndPositions();
  }, [loadMarkets, loadRiskAndPositions]);

  // Select matching market from URL or default to first catalog market
  useEffect(() => {
    if (markets.length === 0) {
      setCurrentMarket(null);
      return;
    }

    if (marketSlug) {
      const needle = marketSlug.toLowerCase();
      const found = markets.find(
        (m) =>
          m.slug?.toLowerCase() === needle ||
          m.id.toLowerCase() === needle ||
          m.symbol.toLowerCase() === needle ||
          m.baseAsset.toLowerCase() === needle
      );
      if (found) {
        setCurrentMarket((prev) => (prev?.id === found.id ? prev : found));
        return;
      }
    }

    setCurrentMarket((prev) => {
      if (prev && markets.some((m) => m.id === prev.id)) return prev;
      return markets[0] ?? null;
    });
  }, [marketSlug, markets]);

  // Keep funding countdown ticking smoothly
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
      setCurrentMarket((prev) =>
        prev && prev.nextFundingTime != null
          ? { ...prev, fundingCountdown: formatFundingCountdown(prev.nextFundingTime, now) }
          : prev
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Initialize authenticated WebSocket connection
  useEffect(() => {
    const client = new MarketDataClient();
    clientRef.current = client;

    client.onConnectionChange((connected) => {
      setIsWsConnected(connected);
      if (connected) void loadRiskAndPositions();
    });

    client.onOrderbook((data) => {
      const applySnapshotToMarket = (market: MarketInfo): MarketInfo => {
        if (market.id !== data.marketId && market.symbol !== data.symbol) return market;
        return {
          ...market,
          markPrice: data.markPrice ?? market.markPrice,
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
        };
      };

      setMarkets((prev) => prev.map(applySnapshotToMarket));
      setCurrentMarket((prev) => (prev ? applySnapshotToMarket(prev) : prev));

      const active = currentMarketRef.current;
      if (
        active &&
        (data.marketId === active.id || (data.symbol && data.symbol === active.symbol))
      ) {
        setOrderbook(data);
      }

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

    client.onTrade((trade) => {
      setTrades((prev) => [trade, ...prev.slice(0, 49)]);
    });

    client.onUserSnapshot(applyAccountSnapshot);

    client.connect({
      marketSymbol: currentMarketRef.current?.symbol,
      watchSymbols: marketsRef.current.map((m) => m.symbol),
      token: isAuthenticated() ? localStorage.getItem('perps_token') : null,
    });

    return () => {
      client.disconnect();
    };
  }, []);

  // Update active market & watched depth subscriptions only when market catalog symbols or active selection change
  const watchedSymbolsKey = markets.map((m) => m.symbol).join('|');
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;
    client.setWatchedMarkets(watchedSymbolsKey ? watchedSymbolsKey.split('|') : []);
    client.setMarket(currentMarket?.symbol ?? null);
  }, [currentMarket?.id, currentMarket?.symbol, watchedSymbolsKey]);

  // Clear cross-market book/trades when switching active market
  useEffect(() => {
    setOrderbook(null);
    setTrades([]);
    setSelectedPrice(null);
  }, [currentMarket?.id]);

  // Sync session in place when storage changes or JWT expires
  useEffect(() => {
    const syncAuth = () => {
      if (!isAuthenticated()) {
        clearAuthState();
        return;
      }
      const nextToken = localStorage.getItem('perps_token');
      const nextUsername = localStorage.getItem('perps_username');
      const decoded = nextToken ? decodeJwt(nextToken) : null;
      const nextUserId = localStorage.getItem('perps_userId') || decoded?.userId || null;
      setSession((prev) => ({
        ...prev,
        token: nextToken,
        userId: nextUserId,
        username: nextUsername,
      }));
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

  const handleSelectMarket = (m: MarketInfo) => {
    setCurrentMarket(m);
    if (onNavigate && m.slug) {
      onNavigate(`/${encodeURIComponent(m.slug)}`);
    }
  };

  const handleAuthSuccess = (token: string, username: string, userId?: string) => {
    localStorage.setItem('perps_token', token);
    localStorage.setItem('perps_username', username);
    if (userId) localStorage.setItem('perps_userId', userId);
    setSession((prev) => ({
      ...prev,
      token,
      userId: userId ?? prev.userId,
      username,
    }));
    setAuthModalOpen(false);
    setAuthNotice(null);
    clientRef.current?.setAuthToken(token);
    void loadMarkets();
    void loadRiskAndPositions();
  };

  const handleLogout = () => {
    localStorage.removeItem('perps_token');
    localStorage.removeItem('perps_username');
    localStorage.removeItem('perps_userId');
    window.dispatchEvent(new Event('perps:auth-changed'));
    clearAuthState();
    if (onNavigate) {
      onNavigate('/');
    } else {
      onBackToLanding();
    }
  };

  const handleOpenDeposit = useCallback(() => {
    if (!session.token || !isAuthenticated()) {
      openAuthModal('signin', 'Sign in to deposit collateral.');
      return;
    }
    setDepositModalOpen(true);
  }, [session.token, openAuthModal]);

  const handleDepositSuccess = () => {
    void loadRiskAndPositions();
  };

  const handleOrderSuccess = (outcome: SubmittedOrderOutcome) => {
    if (outcome.status === 'Open' || outcome.status === 'PartiallyFilled') {
      setOpenOrders((prev) => [
        {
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
        },
        ...prev,
      ]);
    }

    if (outcome.filledQty > 0 || outcome.status !== 'Open') {
      void loadRiskAndPositions();
    }
  };

  const handleCancelOrder = (orderId: string) => {
    setOpenOrders((prev) => prev.filter((o) => o.id !== orderId));
    void loadRiskAndPositions();
  };

  const handleClosePosition = async (pos: Position) => {
    const token = session.token || (isAuthenticated() ? localStorage.getItem('perps_token') : null);
    if (!token) {
      openAuthModal('signin', 'Sign in to close positions.');
      return;
    }
    const maxLev = marketsById[pos.marketId]?.maxLeverage || 50;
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
      throw new Error('No resting liquidity within ±2.5% mark price bound to close position.');
    }

    notify(res.message || 'Close order submitted', 'success');
    await loadRiskAndPositions();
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
              <Chart market={currentMarket} trades={trades} />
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
            void loadMarkets();
            void loadRiskAndPositions();
          }}
        />
      )}
    </div>
  );
};
