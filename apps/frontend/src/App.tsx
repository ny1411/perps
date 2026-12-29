import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { AccountNotifications } from "./components/AccountNotifications";
import { AnimatedInput } from "./components/ui/interactions";
import { ToastStack } from './components/ui/interactions';
import React, { useEffect, useMemo, useState } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useParams,
  useLocation,
} from 'react-router-dom';
import { LandingPage } from './components/LandingPage';
import { TradingTerminal } from './components/TradingTerminal';
import { AuthModal } from './components/AuthModal';
import { BackpackDashboard } from './components/dashboard/BackpackDashboard';
import { AdminConsole } from './components/AdminConsole';
import {
  resolveAdminRouteDecision,
  useAdminAccess,
} from './hooks/useAdminAccess';
import {
  applyUserSnapshotToQueryCache,
  clearPrivateExchangeState,
  useAccountQuery,
  useInsuranceFundQuery,
  useLiquidationsQuery,
  useOnrampMutation,
} from './hooks/useExchangeQueries';
import { queryClient } from './lib/queryClient';
import { isAuthenticated } from './services/api';
import {
  disconnectMarketSocket,
  ensureMarketSocketConnected,
  updateMarketSocketAuth,
  useMarketStore,
} from './stores/marketStore';
import {
  computeHyperliquidRisk,
  formatPrice,
  formatSize,
  formatUsd,
  mapEnginePositionToPosition,
} from './types/exchange';
import { RefreshCw, ShieldCheck } from 'lucide-react';

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const [authed, setAuthed] = useState(() => isAuthenticated());

  useEffect(() => {
    setAuthed(isAuthenticated());

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'perps_token' || e.key === null) {
        setAuthed(isAuthenticated());
      }
    };
    const handleAuthExpired = () => setAuthed(false);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('perps:auth-expired', handleAuthExpired);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('perps:auth-expired', handleAuthExpired);
    };
  }, [location.pathname]);

  if (!authed) {
    return <Navigate to="/" state={{ from: location, requireAuth: true }} replace />;
  }

  return <>{children}</>;
};

const AdminRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const authed = isAuthenticated();
  const token = authed ? localStorage.getItem('perps_token') : null;
  const { status, refresh } = useAdminAccess(token);
  const decision = resolveAdminRouteDecision({ isAuthenticated: authed, status });

  if (decision === 'redirect-home') {
    return <Navigate to="/" state={{ from: location, requireAuth: true }} replace />;
  }

  if (decision === 'loading') {
    return (
      <main className="min-h-screen bg-[#000000] text-white flex items-center justify-center p-6 font-sans ">
        <p role="status" className="text-sm text-zinc-400">
          Verifying administrator access...
        </p>
      </main>
    );
  }

  if (decision === 'error') {
    return (
      <main className="min-h-screen bg-[#000000] text-white flex items-center justify-center p-6 font-sans ">
        <div className="max-w-md rounded-2xl border border-white/10 bg-[#141620] p-6 text-center space-y-4">
          <p role="alert" className="text-sm text-zinc-300">
            Unable to verify administrator access.
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void refresh()}
              className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => navigate('/dashboard', { replace: true })}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white cursor-pointer"
            >
              Back to Dashboard
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (decision === 'redirect-dashboard') {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
};

const LandingPageWrapper: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [authOpen, setAuthOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  useEffect(() => {
    if (location.state?.requireAuth) {
      setAuthNotice('Please sign in to access your account or admin pages');
      setAuthOpen(true);
    }
  }, [location.state]);

  const handleNavigateToTrade = () => {
    navigate('/dashboard');
  };

  const handleNavigateToMarkets = () => {
    navigate('/markets');
  };

  const handleOpenSignIn = () => {
    if (isAuthenticated()) {
      navigate('/dashboard');
    } else {
      setAuthNotice(null);
      setAuthOpen(true);
    }
  };

  const handleAuthSuccess = () => {
    setAuthOpen(false);
    const destination = location.state?.from?.pathname || '/dashboard';
    navigate(destination, { replace: true });
  };

  return (
    <>
      <LandingPage
        onNavigateToTrade={handleNavigateToTrade}
        onNavigateToMarkets={handleNavigateToMarkets}
        onOpenSignIn={handleOpenSignIn}
      />
      <AuthModal
        isOpen={authOpen}
        onClose={() => {
          setAuthOpen(false);
          setAuthNotice(null);
        }}
        onAuthSuccess={handleAuthSuccess}
        notice={authNotice}
      />
    </>
  );
};

const TradingTerminalWrapper: React.FC = () => {
  const { marketSlug } = useParams<{ marketSlug?: string }>();
  const navigate = useNavigate();

  return (
    <TradingTerminal
      onBackToLanding={() => navigate('/')}
      marketSlug={marketSlug ? decodeURIComponent(marketSlug) : undefined}
      onNavigate={(path) => navigate(path)}
    />
  );
};

const AdminPage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <main className="admin-shell min-h-screen bg-[#000000] text-white p-6 md:p-12 font-sans ">
      <div className="mx-auto max-w-3xl">
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="mb-8 text-[#8e8e8e] hover:text-white transition-colors cursor-pointer text-sm"
        >
          ← Back to Dashboard
        </button>
        <div className="rounded-2xl border border-white/10 bg-[#141620] p-6">
          <AdminConsole />
        </div>
      </div>
    </main>
  );
};

const ProfilePage: React.FC = () => {
  const navigate = useNavigate();
  const [authOpen, setAuthOpen] = useState(false);
  const [profileAmount, setProfileAmount] = useState('100');
  const [profileMessage, setProfileMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const [token, setToken] = useState<string | null>(() =>
    isAuthenticated() ? localStorage.getItem('perps_token') : null
  );

  const username = localStorage.getItem('perps_username') || 'Trader';
  const accountQuery = useAccountQuery(token);
  const insuranceFundQuery = useInsuranceFundQuery();
  const liquidationsQuery = useLiquidationsQuery(token, 50);
  const onrampMutation = useOnrampMutation(token);
  const busy = onrampMutation.isPending;

  const marketStatsBySymbol = useMarketStore(
    useShallow((state) => state.marketStatsBySymbol)
  );

  useEffect(() => {
    const sync = () => {
      setToken(isAuthenticated() ? localStorage.getItem('perps_token') : null);
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'perps_token' || e.key === null) sync();
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('perps:auth-changed', sync);
    window.addEventListener('perps:auth-expired', sync);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('perps:auth-changed', sync);
      window.removeEventListener('perps:auth-expired', sync);
    };
  }, []);

  const availableBalance = Number(accountQuery.data?.account.availableBalance ?? 0);
  const lockedBalance = Number(accountQuery.data?.account.lockedBalance ?? 0);
  const insuranceFund = insuranceFundQuery.data ?? null;
  const liquidations = liquidationsQuery.data ?? [];

  const positions = useMemo(() => {
    const raw = accountQuery.data?.account.positions ?? [];
    return raw.map((pos) => {
      const stats = marketStatsBySymbol[pos.symbol] ?? marketStatsBySymbol[pos.marketId];
      const maxLev = stats?.maxLeverage ?? 50;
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
  }, [accountQuery.data, marketStatsBySymbol]);

  const loadAccountAndRisk = async () => {
    await Promise.all([
      insuranceFundQuery.refetch(),
      ...(token ? [accountQuery.refetch(), liquidationsQuery.refetch()] : []),
    ]);
  };

  const submitOnramp = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeToken = isAuthenticated() ? localStorage.getItem('perps_token') : null;
    if (!activeToken) {
      setAuthOpen(true);
      return;
    }
    setProfileMessage('');
    setProfileError('');
    try {
      const data = await onrampMutation.mutateAsync({
        amount: profileAmount,
        onPending: () => setProfileMessage('Operation is pending'),
      });
      setProfileMessage(data.message || 'Balance deposited');
    } catch (e: any) {
      setProfileError(e?.message || 'Deposit failed');
    }
  };

  return (
    <>
      <main className="profile-shell min-h-screen bg-[#000000] p-6 text-white md:p-12 font-sans ">
        <div className="mx-auto max-w-4xl space-y-6">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="text-[#8e8e8e] hover:text-white transition-colors cursor-pointer text-sm"
            >
              ← Back to Dashboard
            </button>
            <button
              type="button"
              onClick={() => void loadAccountAndRisk()}
              className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>

          <header>
            <p className="text-xs uppercase tracking-[.25em] text-[#8e8e8e]">
              Account · {username}
            </p>
            <h1 className="mt-2 text-3xl font-semibold">Your portfolio</h1>
          </header>

          {/* Balance Summary + Deposit */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-white/10 bg-[#121318] p-6 space-y-4">
              <h2 className="text-sm font-bold text-white">Account balance</h2>
              <div className="grid grid-cols-3 gap-3 font-mono text-xs">
                <div className="rounded-xl bg-black/40 border border-white/5 p-3">
                  <div className="text-[10px] font-sans text-[#8e8e8e] uppercase">Total</div>
                  <div className="text-sm font-bold text-white mt-1">
                    {formatUsd(availableBalance + lockedBalance)}
                  </div>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/5 p-3">
                  <div className="text-[10px] font-sans text-[#8e8e8e] uppercase">Available</div>
                  <div className="text-sm font-bold text-emerald-400 mt-1">
                    {formatUsd(availableBalance)}
                  </div>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/5 p-3">
                  <div className="text-[10px] font-sans text-[#8e8e8e] uppercase">Locked</div>
                  <div className="text-sm font-bold text-zinc-300 mt-1">
                    {formatUsd(lockedBalance)}
                  </div>
                </div>
              </div>

              {insuranceFund && (
                <div className="rounded-xl bg-black/40 border border-white/5 p-3.5 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 text-zinc-300">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Global Insurance Fund</span>
                  </div>
                  <span className="font-mono font-bold text-emerald-400">
                    {formatUsd(Number(insuranceFund.balance))}
                  </span>
                </div>
              )}
            </div>

            <form
              onSubmit={submitOnramp}
              className="rounded-2xl border border-white/10 bg-[#121318] p-6"
            >
              <label className="text-sm text-[#8e8e8e] block">
                Deposit USDC collateral
                <AnimatedInput autoScale
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={profileAmount}
                  onChange={(e) => setProfileAmount(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-black/40 p-3.5 text-xl font-mono text-white focus:outline-none focus:border-white/30"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="mt-4 w-full rounded-xl bg-white p-3 text-xs font-semibold text-black hover:bg-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Submitting…' : 'Add collateral'}
              </button>
              {profileMessage && (
                <p role="status" className="mt-3 text-xs text-emerald-400">
                  {profileMessage}
                </p>
              )}
              {profileError && (
                <p role="alert" className="mt-3 text-xs text-red-400">
                  {profileError}
                </p>
              )}
            </form>
          </div>

          {/* Open Positions */}
          <div className="rounded-2xl border border-white/10 bg-[#121318] p-6">
            <h2 className="text-sm font-bold mb-3">Open Positions ({positions.length})</h2>
            {positions.length === 0 ? (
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
                      <th className="text-right">uPnL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {positions.map((pos) => (
                      <tr key={pos.id}>
                        <td className="py-2.5 pr-3 font-sans font-semibold">{pos.symbol}</td>
                        <td
                          className={`pr-3 uppercase ${
                            pos.side === 'long' ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {pos.side} {pos.leverage.toFixed(1).replace(/\.0$/, '')}x
                        </td>
                        <td className="pr-3">{formatSize(pos.size)}</td>
                        <td className="pr-3">${formatPrice(pos.entryPrice)}</td>
                        <td className="pr-3">${formatPrice(pos.markPrice)}</td>
                        <td className="pr-3 text-amber-400">${formatPrice(pos.liquidationPrice)}</td>
                        <td
                          className={`text-right ${
                            pos.pnl >= 0 ? 'text-emerald-400' : 'text-red-400'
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

          {/* Liquidation History */}
          <div className="rounded-2xl border border-white/10 bg-[#121318] p-6">
            <h2 className="text-sm font-bold mb-3">
              Liquidation &amp; ADL History ({liquidations.length})
            </h2>
            {liquidations.length === 0 ? (
              <p className="text-xs text-[#8e8e8e]">No liquidation records.</p>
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
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {liquidations.map((liq) => (
                      <tr key={liq.id}>
                        <td className="py-2.5 pr-3 text-zinc-400">
                          {new Date(liq.timestamp).toLocaleString()}
                        </td>
                        <td className="pr-3 font-sans font-semibold">{liq.symbol}</td>
                        <td className="pr-3 uppercase">{liq.side}</td>
                        <td className="pr-3">{liq.qty}</td>
                        <td className="pr-3">
                          ${formatPrice(Number(liq.markPrice))} / $
                          {formatPrice(Number(liq.liquidationPrice))}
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
      </main>

      <AuthModal
        isOpen={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthSuccess={() => {
          setAuthOpen(false);
          void loadAccountAndRisk();
        }}
      />
    </>
  );
};

const RouteSurface: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const [token, setToken] = useState<string | null>(() =>
    isAuthenticated() ? localStorage.getItem('perps_token') : null
  );

  useEffect(() => {
    const syncToken = () => {
      const nextToken = isAuthenticated() ? localStorage.getItem('perps_token') : null;
      setToken(nextToken);
      updateMarketSocketAuth(nextToken);
    };
    const handleExpired = () => {
      setToken(null);
      clearPrivateExchangeState(qc);
    };
    syncToken();
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'perps_token' || e.key === null) syncToken();
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('perps:auth-expired', handleExpired);
    window.addEventListener('perps:auth-changed', syncToken);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('perps:auth-expired', handleExpired);
      window.removeEventListener('perps:auth-changed', syncToken);
    };
  }, [pathname, qc]);

  useEffect(() => {
    const initialToken = isAuthenticated() ? localStorage.getItem('perps_token') : null;
    ensureMarketSocketConnected({
      token: initialToken,
      onUserSnapshot: (snapshot) => applyUserSnapshotToQueryCache(qc, snapshot),
      onReconnect: () => {
        if (isAuthenticated()) {
          void qc.invalidateQueries({ queryKey: ['account'] });
        }
      },
    });
    return () => {
      disconnectMarketSocket();
    };
  }, [qc]);

  return (
    <div className={pathname === '/' || pathname === '/index.html' ? 'public-surface' : 'app-surface'}>
      <AccountNotifications token={token} />
      {children}
    </div>
  );
};

const FallbackRoute: React.FC = () => (
  <Navigate to={isAuthenticated() ? '/dashboard' : '/'} replace />
);

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <RouteSurface>
        <ToastStack />
        <Routes>
          <Route path="/" element={<LandingPageWrapper />} />
          <Route path="/index.html" element={<Navigate to="/" replace />} />

          <Route
            path="/dashboard"
            element={<BackpackDashboard initialTab="dashboard" />}
          />
          <Route
            path="/markets"
            element={<BackpackDashboard initialTab="markets" />}
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute>
                <AdminRoute>
                  <AdminPage />
                </AdminRoute>
              </ProtectedRoute>
            }
          />
          <Route
            path="/profile"
            element={
              <ProtectedRoute>
                <ProfilePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/trade"
            element={<TradingTerminalWrapper />}
          />
          <Route
            path="/:marketSlug"
            element={<TradingTerminalWrapper />}
          />

          <Route path="*" element={<FallbackRoute />} />
        </Routes>
        </RouteSurface>
      </BrowserRouter>
    </QueryClientProvider>
  );
};

export default App;
