import React, { useState } from 'react';
import {
  apiAdminCreateMarket,
  apiAdminRetryMarket,
  apiAdminLaunchMarket,
} from '../services/api';
import {
  X,
  Shield,
  Layers,
  RotateCcw,
  Rocket,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
} from 'lucide-react';

interface AdminModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AdminModal: React.FC<AdminModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<'create' | 'retry' | 'launch'>('create');
  const [adminSecret, setAdminSecret] = useState('test1234');

  // Create market state
  const [slug, setSlug] = useState('SOL-USDC');
  const [symbol, setSymbol] = useState('SOL_USDC');
  const [imageUrl, setImageUrl] = useState('https://cryptologos.cc/logos/solana-sol-logo.png');
  const [wssURL, setWssURL] = useState('wss://fstream.binance.com/ws');
  const [httpsURL, setHttpsURL] = useState('https://fapi.binance.com/fapi/v1/depth?symbol=SOLUSDC');

  // Retry & Launch state
  const [marketId, setMarketId] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastCreatedId, setLastCreatedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const loadPreset = (preset: 'SOL' | 'BTC' | 'ETH') => {
    if (preset === 'SOL') {
      setSlug('SOL-USDC');
      setSymbol('SOL_USDC');
      setImageUrl('https://cryptologos.cc/logos/solana-sol-logo.png');
      setWssURL('wss://fstream.binance.com/ws');
      setHttpsURL('https://fapi.binance.com/fapi/v1/depth?symbol=SOLUSDC');
    } else if (preset === 'BTC') {
      setSlug('BTC-USDC');
      setSymbol('BTC_USDC');
      setImageUrl('https://cryptologos.cc/logos/bitcoin-btc-logo.png');
      setWssURL('wss://fstream.binance.com/ws');
      setHttpsURL('https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDC');
    } else if (preset === 'ETH') {
      setSlug('ETH-USDC');
      setSymbol('ETH_USDC');
      setImageUrl('https://cryptologos.cc/logos/ethereum-eth-logo.png');
      setWssURL('wss://fstream.binance.com/ws');
      setHttpsURL('https://fapi.binance.com/fapi/v1/depth?symbol=ETHUSDC');
    }
  };

  const handleCopyId = (id: string) => {
    navigator.clipboard.writeText(id);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCreateMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      const res = await apiAdminCreateMarket(adminSecret, {
        slug: slug.trim(),
        symbol: symbol.trim(),
        imageUrl,
        wssURL,
        httpsURL,
      });

      const newId = res.marketId || '';
      setLastCreatedId(newId);
      if (newId) setMarketId(newId);
      setSuccessMsg(res.message || 'Market created successfully!');
    } catch (err: any) {
      setError(err.message || 'Failed to create market');
    } finally {
      setLoading(false);
    }
  };

  const handleRetryMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!marketId.trim()) {
      setError('Please provide a Market ID');
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      const res = await apiAdminRetryMarket(adminSecret, marketId.trim());
      setSuccessMsg(res.message || 'Market initialization retried successfully');
    } catch (err: any) {
      setError(err.message || 'Failed to retry market init');
    } finally {
      setLoading(false);
    }
  };

  const handleLaunchMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!marketId.trim()) {
      setError('Please provide a Market ID');
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      const res = await apiAdminLaunchMarket(adminSecret, marketId.trim());
      setSuccessMsg(res.message || 'Market launched and user balances seeded');
    } catch (err: any) {
      setError(err.message || 'Failed to launch market');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md select-none">
      <div className="relative w-full max-w-lg bg-[#141620] border border-white/10 rounded-2xl p-6 shadow-2xl text-white font-sans max-h-[90vh] overflow-y-auto">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-zinc-400 hover:text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-400">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold flex items-center gap-2">
              <span>Admin & Engine Console</span>
              <span className="text-[10px] bg-purple-500/20 text-purple-300 border border-purple-500/30 px-2 py-0.5 rounded-full font-mono">
                Backend Routes
              </span>
            </h3>
            <p className="text-xs text-zinc-400">
              Manage perpetual markets, engine synchronization, and liquidity launch
            </p>
          </div>
        </div>

        {/* Global Admin Secret Field */}
        <div className="mb-4 bg-[#0d0e14] p-3 rounded-xl border border-white/5">
          <label className="block text-[11px] font-mono text-zinc-400 mb-1">
            Admin Secret (Header: token)
          </label>
          <input
            type="password"
            value={adminSecret}
            onChange={(e) => setAdminSecret(e.target.value)}
            placeholder="test1234"
            className="w-full bg-[#151722] border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white font-mono outline-none focus:border-purple-500/50"
          />
          <div className="text-[10px] text-zinc-500 mt-1">
            Default test key: <code className="text-purple-300 font-mono">test1234</code>
          </div>
        </div>

        {/* Nav Tabs */}
        <div className="grid grid-cols-3 gap-1 p-1 bg-[#0d0e14] rounded-xl mb-4 border border-white/5 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setActiveTab('create');
              setError(null);
              setSuccessMsg(null);
            }}
            className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'create'
                ? 'bg-purple-600 text-white font-bold shadow'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Create Market</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('retry');
              setError(null);
              setSuccessMsg(null);
            }}
            className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'retry'
                ? 'bg-purple-600 text-white font-bold shadow'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Retry Init</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('launch');
              setError(null);
              setSuccessMsg(null);
            }}
            className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'launch'
                ? 'bg-purple-600 text-white font-bold shadow'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>Launch Market</span>
          </button>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Success Alert */}
        {successMsg && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs flex flex-col gap-1.5">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
            {lastCreatedId && (
              <div className="flex items-center justify-between bg-black/40 px-2.5 py-1.5 rounded-lg font-mono text-[11px] text-zinc-300">
                <span className="truncate mr-2">ID: {lastCreatedId}</span>
                <button
                  onClick={() => handleCopyId(lastCreatedId)}
                  className="flex items-center gap-1 text-purple-300 hover:text-purple-200"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Tab 1: Create Market */}
        {activeTab === 'create' && (
          <form onSubmit={handleCreateMarket} className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400 uppercase font-mono">Quick Presets</span>
              <div className="flex gap-1.5">
                {(['SOL', 'BTC', 'ETH'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => loadPreset(p)}
                    className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-[10px] font-mono text-zinc-300 border border-white/5"
                  >
                    {p}-USDC
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">Market Slug</label>
              <input
                type="text"
                required
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="SOL-USDC"
                className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">Market Symbol (WebSocket topic)</label>
              <input
                type="text"
                required
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder="SOL_USDC"
                pattern="[A-Za-z0-9_-]+"
                className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">Image URL</label>
              <input
                type="url"
                required
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://..."
                className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">WebSocket URL (Feed)</label>
              <input
                type="text"
                required
                value={wssURL}
                onChange={(e) => setWssURL(e.target.value)}
                placeholder="wss://fstream.binance.com/ws"
                className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">
                HTTPS URL (Depth Snapshot)
              </label>
              <input
                type="url"
                required
                value={httpsURL}
                onChange={(e) => setHttpsURL(e.target.value)}
                placeholder="https://fapi.binance.com/fapi/v1/depth?symbol=SOLUSDC"
                className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
              />
            </div>

            <div className="text-[10px] text-zinc-500 bg-[#0d0e14] p-2.5 rounded-lg border border-white/5 font-mono">
              POST /admin/market &rarr; Creates in DB and pushes create_market to Redis engine queue.
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 mt-1 rounded-xl font-bold text-xs bg-purple-600 hover:bg-purple-500 text-white transition-all shadow-lg flex items-center justify-center gap-2"
            >
              {loading ? 'Creating Market in Engine...' : 'Execute POST /admin/market'}
            </button>
          </form>
        )}

        {/* Tab 2: Retry Market Engine Init */}
        {activeTab === 'retry' && (
          <form onSubmit={handleRetryMarket} className="flex flex-col gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">Market ID (UUID)</label>
              <input
                type="text"
                required
                value={marketId}
                onChange={(e) => setMarketId(e.target.value)}
                placeholder="e.g. 6a546f30-22e0-4473-9a8d-04a11ffeec96"
                className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
              />
            </div>

            <div className="text-[10px] text-zinc-500 bg-[#0d0e14] p-2.5 rounded-lg border border-white/5 font-mono">
              POST /admin/market/:marketId/retry &rarr; Re-dispatches create_market command to engine for unconfirmed markets.
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 mt-1 rounded-xl font-bold text-xs bg-purple-600 hover:bg-purple-500 text-white transition-all shadow-lg flex items-center justify-center gap-2"
            >
              {loading ? 'Retrying Initialization...' : 'Execute POST /admin/market/:id/retry'}
            </button>
          </form>
        )}

        {/* Tab 3: Launch Market */}
        {activeTab === 'launch' && (
          <form onSubmit={handleLaunchMarket} className="flex flex-col gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">Market ID (UUID)</label>
              <input
                type="text"
                required
                value={marketId}
                onChange={(e) => setMarketId(e.target.value)}
                placeholder="e.g. 6a546f30-22e0-4473-9a8d-04a11ffeec96"
                className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
              />
            </div>

            <div className="text-[10px] text-zinc-400 bg-[#0d0e14] p-3 rounded-lg border border-white/5 space-y-1">
              <div className="font-semibold text-white">Route Workflow:</div>
              <div>1. Checks market existence in DB.</div>
              <div>2. Sends initialization command to engine matching queue.</div>
              <div>3. Iterates all database users and onramps balances to the engine.</div>
              <div>4. Marks orderbook open for new live orders.</div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 mt-1 rounded-xl font-bold text-xs bg-purple-600 hover:bg-purple-500 text-white transition-all shadow-lg flex items-center justify-center gap-2"
            >
              {loading ? 'Launching Market & Seeding Balances...' : 'Execute POST /admin/markets/launch'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
