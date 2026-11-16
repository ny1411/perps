import React, { useState, useEffect } from 'react';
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
import { apiOnramp, isAuthenticated, request } from './services/api';

// Protected Route Guard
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

// 1. Landing Page Wrapper
const LandingPageWrapper: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [authOpen, setAuthOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  useEffect(() => {
    if (location.state?.requireAuth) {
      setAuthNotice('Please sign in to access the dashboard and trading pages');
      setAuthOpen(true);
    }
  }, [location.state]);

  const handleNavigateToTrade = () => {
    if (isAuthenticated()) {
      navigate('/dashboard');
    } else {
      setAuthNotice('Please sign in to access perpetuals trading');
      setAuthOpen(true);
    }
  };

  const handleNavigateToMarkets = () => {
    if (isAuthenticated()) {
      navigate('/markets');
    } else {
      setAuthNotice('Please sign in to view markets');
      setAuthOpen(true);
    }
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

// 2. Trading Terminal Wrapper
const TradingTerminalWrapper: React.FC = () => {
  const { marketSlug } = useParams<{ marketSlug?: string }>();
  const navigate = useNavigate();
  const [authOpen, setAuthOpen] = useState(false);

  return (
    <>
      <TradingTerminal
        onBackToLanding={() => navigate('/')}
        marketSlug={marketSlug ? decodeURIComponent(marketSlug) : 'SOL-PERP'}
        onNavigate={(path) => navigate(path)}
      />
      <AuthModal
        isOpen={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthSuccess={() => setAuthOpen(false)}
      />
    </>
  );
};

// 3. Admin Standalone Route
const AdminPage: React.FC = () => {
  const navigate = useNavigate();
  const [marketForm, setMarketForm] = useState({
    slug: '',
    symbol: '',
    imageUrl: '',
    wssURL: '',
    httpsURL: '',
  });
  const [marketId, setMarketId] = useState('');
  const [adminSecret, setAdminSecret] = useState('');
  const [adminMessage, setAdminMessage] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

  const callAdmin = async (endpoint: string, body: unknown) => {
    return request(endpoint, {
      method: 'POST',
      token: adminSecret,
      body: JSON.stringify(body),
    });
  };

  const submitMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminBusy(true);
    setAdminMessage('');
    try {
      const data = await callAdmin('/admin/market', {
        ...marketForm,
        slug: marketForm.slug.trim(),
        symbol: marketForm.symbol.trim(),
      });
      setMarketId(data.marketId);
      setAdminMessage(data.message || 'Market created');
    } catch (e: any) {
      setAdminMessage(e.message);
    } finally {
      setAdminBusy(false);
    }
  };

  const adminAction = async (action: 'retry' | 'launch') => {
    setAdminBusy(true);
    setAdminMessage('');
    try {
      const data = await callAdmin(
        action === 'retry'
          ? `/admin/market/${encodeURIComponent(marketId)}/retry`
          : '/admin/markets/launch',
        action === 'retry' ? {} : { marketId }
      );
      setAdminMessage(data.message || 'Done');
    } catch (e: any) {
      setAdminMessage(e.message);
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#000000] text-white p-6 md:p-12 font-sans select-none">
      <button
        onClick={() => navigate('/dashboard')}
        className="mb-8 text-[#8e8e8e] hover:text-white transition-colors cursor-pointer"
      >
        ← Back to Dashboard
      </button>
      <section className="mx-auto max-w-3xl">
        <p className="text-xs uppercase tracking-[.25em] text-[#8e8e8e]">Operations</p>
        <h1 className="mt-2 text-4xl font-semibold">Market control</h1>
        <p className="mt-3 text-[#8e8e8e]">
          Create, initialize, and launch a market through the backend admin routes.
        </p>
        <label className="mt-8 block text-sm text-[#8e8e8e]">
          Admin secret
          <input
            type="password"
            value={adminSecret}
            onChange={(e) => setAdminSecret(e.target.value)}
            className="mt-2 w-full rounded-xl border border-white/10 bg-[#16171d] p-3 text-white focus:outline-none focus:border-white/30"
          />
        </label>
        <form
          onSubmit={submitMarket}
          className="mt-5 grid gap-3 rounded-2xl border border-white/10 bg-[#121318] p-5"
        >
          {(
            [
              ['slug', 'Market slug'],
              ['symbol', 'Market symbol (for example SOL_USDC)'],
              ['imageUrl', 'Image URL'],
              ['wssURL', 'WebSocket feed URL'],
              ['httpsURL', 'Depth snapshot URL'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="text-sm text-[#8e8e8e]">
              {label}
              <input
                required
                pattern={key === 'symbol' ? '[A-Za-z0-9_-]+' : undefined}
                value={marketForm[key]}
                onChange={(e) =>
                  setMarketForm({ ...marketForm, [key]: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 p-3 text-white focus:outline-none focus:border-white/30"
              />
            </label>
          ))}
          <button
            disabled={adminBusy}
            className="rounded-xl bg-white p-3 font-semibold text-black hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            {adminBusy ? 'Working…' : 'Create market'}
          </button>
        </form>
        <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#121318] p-5">
          <label className="text-sm text-[#8e8e8e]">
            Market ID
            <input
              value={marketId}
              onChange={(e) => setMarketId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 p-3 text-white focus:outline-none focus:border-white/30"
            />
          </label>
          <div className="flex gap-3">
            <button
              disabled={!marketId || adminBusy}
              onClick={() => adminAction('retry')}
              className="flex-1 rounded-xl border border-white/15 p-3 hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-50"
            >
              Retry initialization
            </button>
            <button
              disabled={!marketId || adminBusy}
              onClick={() => adminAction('launch')}
              className="flex-1 rounded-xl bg-emerald-400 p-3 font-semibold text-black hover:bg-emerald-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              Launch market
            </button>
          </div>
        </div>
        {adminMessage && (
          <p role="status" className="mt-4 text-sm text-zinc-300">
            {adminMessage}
          </p>
        )}
      </section>
    </main>
  );
};

// 4. Funding Profile Route
const ProfilePage: React.FC = () => {
  const navigate = useNavigate();
  const [authOpen, setAuthOpen] = useState(false);
  const [profileAmount, setProfileAmount] = useState('100');
  const [profileMessage, setProfileMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const submitOnramp = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = localStorage.getItem('perps_token');
    if (!token) {
      setAuthOpen(true);
      return;
    }
    setBusy(true);
    setProfileMessage('');
    try {
      const data = await apiOnramp(token, profileAmount);
      setProfileMessage(data.message || 'Balance updated');
    } catch (e: any) {
      setProfileMessage(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <main className="min-h-screen bg-[#000000] p-6 text-white md:p-12 font-sans select-none">
        <button
          onClick={() => navigate('/dashboard')}
          className="mb-8 text-[#8e8e8e] hover:text-white transition-colors cursor-pointer"
        >
          ← Back to Dashboard
        </button>
        <section className="mx-auto max-w-xl">
          <p className="text-xs uppercase tracking-[.25em] text-[#8e8e8e]">Account</p>
          <h1 className="mt-2 text-4xl font-semibold">Funding profile</h1>
          <p className="mt-3 text-[#8e8e8e]">Add USDC collateral to your trading balance.</p>
          <form
            onSubmit={submitOnramp}
            className="mt-8 rounded-2xl border border-white/10 bg-[#121318] p-6"
          >
            <label className="text-sm text-[#8e8e8e]">
              Amount in USDC
              <input
                type="number"
                min="0.01"
                step="any"
                required
                value={profileAmount}
                onChange={(e) => setProfileAmount(e.target.value)}
                className="mt-2 w-full rounded-xl border border-white/10 bg-black/40 p-4 text-2xl text-white focus:outline-none focus:border-white/30"
              />
            </label>
            <button
              disabled={busy}
              className="mt-4 w-full rounded-xl bg-white p-3 font-semibold text-black hover:bg-zinc-200 transition-colors cursor-pointer"
            >
              {busy ? 'Submitting…' : 'Add collateral'}
            </button>
            {profileMessage && (
              <p role="status" className="mt-4 text-sm text-zinc-300">
                {profileMessage}
              </p>
            )}
          </form>
        </section>
      </main>
      <AuthModal
        isOpen={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthSuccess={() => setAuthOpen(false)}
      />
    </>
  );
};

// Main App with React Browser Router
export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <Routes>
        {/* Public Landing Page: Accessible by everyone, unauthenticated default */}
        <Route path="/" element={<LandingPageWrapper />} />

        {/* Protected Dashboard & Market Routes: Require Authentication */}
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <BackpackDashboard initialTab="dashboard" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/markets"
          element={
            <ProtectedRoute>
              <BackpackDashboard initialTab="markets" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin"
          element={
            <ProtectedRoute>
              <AdminPage />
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
          element={
            <ProtectedRoute>
              <TradingTerminalWrapper />
            </ProtectedRoute>
          }
        />
        <Route
          path="/:marketSlug"
          element={
            <ProtectedRoute>
              <TradingTerminalWrapper />
            </ProtectedRoute>
          }
        />

        {/* Fallback route: allow user to only access landing page if not authenticated */}
        <Route
          path="*"
          element={
            isAuthenticated() ? (
              <Navigate to="/dashboard" replace />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
      </Routes>
    </BrowserRouter>
  );
};

export default App;
