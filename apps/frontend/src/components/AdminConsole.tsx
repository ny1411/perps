import React, { useEffect, useState } from 'react';
import {
  apiGetCurrentUser,
  apiAdminCreateMarket,
  apiAdminLaunchMarket,
  apiAdminRetryMarket,
  apiGetDashboard,
  EXCHANGE_FEED_SPECS,
  validateFeedsClient,
} from '../services/api';
import type { ExchangeId, MarketCatalogItem, MarketFeedConfig } from '../types/exchange';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Layers,
  Plus,
  Rocket,
  RotateCcw,
  Shield,
  Trash2,
} from 'lucide-react';

type PresetKey = 'SOL' | 'BTC' | 'ETH';

const PRESETS: Record<
  PresetKey,
  {
    slug: string;
    symbol: string;
    imageUrl: string;
    feeds: MarketFeedConfig[];
  }
> = {
  SOL: {
    slug: 'SOL-USDC',
    symbol: 'SOL_USDC',
    imageUrl: 'https://cryptologos.cc/logos/solana-sol-logo.png',
    feeds: [
      {
        exchange: 'binance',
        weight: 60,
        httpsURL: 'https://api.binance.com/api/v3/trades?symbol=SOLUSDC',
        wssURL: 'wss://stream.binance.com:9443/ws',
      },
      {
        exchange: 'backpack',
        weight: 40,
        httpsURL: 'https://api.backpack.exchange/api/v1/trades?symbol=SOL_USDC',
        wssURL: 'wss://ws.backpack.exchange/',
      },
    ],
  },
  BTC: {
    slug: 'BTC-USDC',
    symbol: 'BTC_USDC',
    imageUrl: 'https://cryptologos.cc/logos/bitcoin-btc-logo.png',
    feeds: [
      {
        exchange: 'binance',
        weight: 60,
        httpsURL: 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT',
        wssURL: 'wss://stream.binance.com:9443/ws',
      },
      {
        exchange: 'backpack',
        weight: 40,
        httpsURL: 'https://api.backpack.exchange/api/v1/trades?symbol=BTC_USDC',
        wssURL: 'wss://ws.backpack.exchange/',
      },
    ],
  },
  ETH: {
    slug: 'ETH-USDC',
    symbol: 'ETH_USDC',
    imageUrl: 'https://cryptologos.cc/logos/ethereum-eth-logo.png',
    feeds: [
      {
        exchange: 'binance',
        weight: 60,
        httpsURL: 'https://api.binance.com/api/v3/trades?symbol=ETHUSDT',
        wssURL: 'wss://stream.binance.com:9443/ws',
      },
      {
        exchange: 'backpack',
        weight: 40,
        httpsURL: 'https://api.backpack.exchange/api/v1/trades?symbol=ETH_USDC',
        wssURL: 'wss://ws.backpack.exchange/',
      },
    ],
  },
};

interface AdminConsoleProps {
  onMarketMutated?: () => void;
  compact?: boolean;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  onMarketMutated,
  compact = false,
}) => {
  const [activeTab, setActiveTab] = useState<'create' | 'retry' | 'launch'>('create');
  const [adminSecret, setAdminSecret] = useState('');
  const [access, setAccess] = useState<'loading' | 'allowed' | 'denied' | 'error'>('loading');

  const [slug, setSlug] = useState(PRESETS.SOL.slug);
  const [symbol, setSymbol] = useState(PRESETS.SOL.symbol);
  const [imageUrl, setImageUrl] = useState(PRESETS.SOL.imageUrl);
  const [feeds, setFeeds] = useState<MarketFeedConfig[]>(PRESETS.SOL.feeds);

  const [marketId, setMarketId] = useState('');
  const [catalogMarkets, setCatalogMarkets] = useState<MarketCatalogItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastCreatedId, setLastCreatedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const fetchCatalog = async () => {
    const token = localStorage.getItem('perps_token');
    if (!token) return;
    try {
      const data = await apiGetDashboard(token);
      if (Array.isArray(data.markets)) {
        setCatalogMarkets(data.markets);
        if (!marketId && data.markets.length > 0) {
          setMarketId(data.markets[0].id);
        }
      }
    } catch {
      // ignore catalog fetch errors in admin console
    }
  };

  useEffect(() => {
    let active = true;
    const token = localStorage.getItem('perps_token');
    if (!token) { setAccess('denied'); return; }
    void apiGetCurrentUser(token).then(({ user }) => {
      if (!active) return;
      setAccess(user.isAdmin ? 'allowed' : 'denied');
      if (user.isAdmin) void fetchCatalog();
    }).catch(() => { if (active) setAccess('error'); });
    return () => { active = false; };
  }, []);

  const loadPreset = (preset: PresetKey) => {
    const p = PRESETS[preset];
    setSlug(p.slug);
    setSymbol(p.symbol);
    setImageUrl(p.imageUrl);
    setFeeds(p.feeds.map((f) => ({ ...f })));
    setError(null);
  };

  const updateFeed = (index: number, patch: Partial<MarketFeedConfig>) => {
    setFeeds((prev) =>
      prev.map((feed, idx) => {
        if (idx !== index) return feed;
        if (patch.exchange && patch.exchange !== feed.exchange) {
          const spec = EXCHANGE_FEED_SPECS[patch.exchange];
          const cleanBase = symbol.split(/[_-]/)[0]?.toUpperCase() || 'SOL';
          const pair =
            patch.exchange === 'binance' ? `${cleanBase}USDC` : `${cleanBase}_USDC`;
          return {
            ...feed,
            exchange: patch.exchange,
            httpsURL: spec.defaultHttpsURL(pair),
            wssURL: spec.defaultWssURL(pair),
          };
        }
        return { ...feed, ...patch };
      })
    );
  };

  const addFeedRow = () => {
    const used = new Set(feeds.map((f) => f.exchange));
    const availableExchange: ExchangeId | undefined = (
      ['binance', 'backpack'] as const
    ).find((ex) => !used.has(ex));
    if (!availableExchange) return;
    const cleanBase = symbol.split(/[_-]/)[0]?.toUpperCase() || 'SOL';
    const pair =
      availableExchange === 'binance' ? `${cleanBase}USDC` : `${cleanBase}_USDC`;
    const remainingWeight = Math.max(
      1,
      100 - feeds.reduce((sum, f) => sum + (Number(f.weight) || 0), 0)
    );
    setFeeds((prev) => [
      ...prev,
      {
        exchange: availableExchange,
        weight: remainingWeight,
        httpsURL: EXCHANGE_FEED_SPECS[availableExchange].defaultHttpsURL(pair),
        wssURL: EXCHANGE_FEED_SPECS[availableExchange].defaultWssURL(pair),
      },
    ]);
  };

  const removeFeedRow = (index: number) => {
    if (feeds.length <= 1) return;
    setFeeds((prev) => prev.filter((_, idx) => idx !== index));
  };

  const totalWeight = feeds.reduce((sum, f) => sum + (Number(f.weight) || 0), 0);
  const weightSumValid = Math.abs(totalWeight - 100) < 1e-6;

  const handleCopyId = (id: string) => {
    navigator.clipboard?.writeText(id);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCreateMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!adminSecret.trim()) {
      setError('Enter the ADMIN_SECRET configured on the backend.');
      return;
    }

    const validationError = validateFeedsClient(feeds);
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    try {
      const res = await apiAdminCreateMarket(localStorage.getItem('perps_token') ?? '', adminSecret.trim(), {
        slug: slug.trim(),
        symbol: symbol.trim(),
        imageUrl: imageUrl.trim(),
        feeds: feeds.map((f) => ({
          exchange: f.exchange,
          weight: Number(f.weight),
          httpsURL: f.httpsURL.trim(),
          wssURL: f.wssURL.trim(),
        })),
      }, () => setSuccessMsg('Operation is pending'));

      const newId = res.marketId || '';
      setLastCreatedId(newId);
      if (newId) setMarketId(newId);
      setSuccessMsg(res.message || 'Market created successfully!');
      await fetchCatalog();
      onMarketMutated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to create market');
    } finally {
      setLoading(false);
    }
  };

  const handleRetryMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!adminSecret.trim()) {
      setError('Enter the ADMIN_SECRET configured on the backend.');
      return;
    }
    if (!marketId.trim()) {
      setError('Please select or enter a Market ID.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiAdminRetryMarket(localStorage.getItem('perps_token') ?? '', adminSecret.trim(), marketId.trim(), () => setSuccessMsg('Operation is pending'));
      setSuccessMsg(res.message || 'Market initialization retried successfully');
      onMarketMutated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to retry market initialization');
    } finally {
      setLoading(false);
    }
  };

  const handleLaunchMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!adminSecret.trim()) {
      setError('Enter the ADMIN_SECRET configured on the backend.');
      return;
    }
    if (!marketId.trim()) {
      setError('Please select or enter a Market ID.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiAdminLaunchMarket(localStorage.getItem('perps_token') ?? '', adminSecret.trim(), marketId.trim(), () => setSuccessMsg('Operation is pending'));
      setSuccessMsg(res.message || 'Market launched and user balances seeded');
      onMarketMutated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to launch market');
    } finally {
      setLoading(false);
    }
  };

  if (access !== 'allowed') {
    return <p role="status" className="text-sm text-slate-300">{access === 'loading' ? 'Checking admin access...' : access === 'denied' ? 'An administrator account is required.' : 'Unable to verify admin access. Reopen this panel to retry.'}</p>;
  }

  return (
    <div className="text-white font-sans">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-400 flex-shrink-0">
          <Shield className="w-5 h-5" />
        </div>
        <div>
          <h3 className="text-base font-bold flex flex-wrap items-center gap-2">
            <span>Market Control &amp; Engine Admin</span>
            <span className="text-[10px] bg-purple-500/20 text-purple-300 border border-purple-500/30 px-2 py-0.5 rounded-full font-mono">
              /admin/*
            </span>
          </h3>
          <p className="text-xs text-zinc-400">
            Configure weighted Binance/Backpack spot oracle feeds and initialize markets in the engine.
          </p>
        </div>
      </div>

      {/* Admin Secret Input */}
      <div className="mb-4 bg-[#0d0e14] p-3 rounded-xl border border-white/10">
        <label className="block text-[11px] font-mono text-zinc-400 mb-1">
          Admin Secret (header: <code className="text-purple-300">x-admin-key</code>)
        </label>
        <input
          type="password"
          value={adminSecret}
          onChange={(e) => setAdminSecret(e.target.value)}
          placeholder="Enter backend ADMIN_SECRET"
          className="w-full bg-[#151722] border border-white/10 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
        />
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
          className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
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
          className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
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
          className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeTab === 'launch'
              ? 'bg-purple-600 text-white font-bold shadow'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          <Rocket className="w-3.5 h-3.5" />
          <span>Launch Market</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs flex flex-col gap-1.5"
        >
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
          {lastCreatedId && (
            <div className="flex items-center justify-between bg-black/40 px-2.5 py-1.5 rounded-lg font-mono text-[11px] text-zinc-300">
              <span className="truncate mr-2">Market ID: {lastCreatedId}</span>
              <button
                type="button"
                onClick={() => handleCopyId(lastCreatedId)}
                className="flex items-center gap-1 text-purple-300 hover:text-purple-200 cursor-pointer"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Create Market Tab */}
      {activeTab === 'create' && (
        <form onSubmit={handleCreateMarket} className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-400 uppercase font-mono">
              Spot Feed Presets
            </span>
            <div className="flex gap-1.5">
              {(['SOL', 'BTC', 'ETH'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => loadPreset(p)}
                  className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] font-mono text-zinc-300 border border-white/10 cursor-pointer transition-colors"
                >
                  {p}-USDC
                </button>
              ))}
            </div>
          </div>

          <div className={compact ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 sm:grid-cols-2 gap-3'}>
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
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">
                Market Symbol (WS topic)
              </label>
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

          {/* Multi-Exchange Spot Feeds */}
          <div className="rounded-xl border border-white/10 bg-[#0d0e14] p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-mono uppercase text-zinc-300 font-semibold">
                  Index Price Spot Feeds
                </div>
                <div className="text-[10px] text-zinc-500">
                  Binance &amp; Backpack spot pairs. Weights must sum strictly to 100%.
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                    weightSumValid
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      : 'bg-red-500/15 text-red-400 border-red-500/30'
                  }`}
                >
                  Sum: {totalWeight}%
                </span>
                {feeds.length < 2 && (
                  <button
                    type="button"
                    onClick={addFeedRow}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[10px] font-mono text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Add Feed
                  </button>
                )}
              </div>
            </div>

            {feeds.map((feed, idx) => (
              <div
                key={`${feed.exchange}-${idx}`}
                className="rounded-lg border border-white/10 bg-[#141620] p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1">
                    <select
                      value={feed.exchange}
                      onChange={(e) =>
                        updateFeed(idx, { exchange: e.target.value as ExchangeId })
                      }
                      className="bg-[#0d0e14] border border-white/10 rounded-md px-2 py-1.5 text-xs font-mono text-white outline-none focus:border-purple-500/50"
                    >
                      <option value="binance">Binance Spot</option>
                      <option value="backpack">Backpack Spot</option>
                    </select>
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-mono text-zinc-400">Weight</label>
                      <input
                        type="number"
                        min="0.01"
                        max="100"
                        step="any"
                        required
                        value={feed.weight}
                        onChange={(e) =>
                          updateFeed(idx, { weight: parseFloat(e.target.value) || 0 })
                        }
                        className="w-20 bg-[#0d0e14] border border-white/10 rounded-md px-2 py-1.5 text-xs font-mono text-white outline-none focus:border-purple-500/50"
                      />
                      <span className="text-[10px] font-mono text-zinc-500">%</span>
                    </div>
                  </div>
                  {feeds.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeFeedRow(idx)}
                      className="p-1 text-zinc-500 hover:text-red-400 transition-colors cursor-pointer"
                      title="Remove feed"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] text-zinc-400 mb-1 font-mono">
                    Spot HTTPS Endpoint ({EXCHANGE_FEED_SPECS[feed.exchange].httpPathPrefixes.join(' | ')})
                  </label>
                  <input
                    type="url"
                    required
                    value={feed.httpsURL}
                    onChange={(e) => updateFeed(idx, { httpsURL: e.target.value })}
                    className="w-full bg-[#0d0e14] border border-white/10 rounded-md px-2.5 py-1.5 text-[11px] font-mono text-white outline-none focus:border-purple-500/50"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-zinc-400 mb-1 font-mono">
                    Spot WebSocket Endpoint
                  </label>
                  <input
                    type="text"
                    required
                    value={feed.wssURL}
                    onChange={(e) => updateFeed(idx, { wssURL: e.target.value })}
                    className="w-full bg-[#0d0e14] border border-white/10 rounded-md px-2.5 py-1.5 text-[11px] font-mono text-white outline-none focus:border-purple-500/50"
                  />
                </div>
              </div>
            ))}
          </div>

          <button
            type="submit"
            disabled={loading || !weightSumValid}
            className="w-full py-2.5 mt-1 rounded-xl font-bold text-xs bg-purple-600 hover:bg-purple-500 text-white transition-all shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {loading ? 'Creating Market in Engine...' : 'Create Market (POST /admin/market)'}
          </button>
        </form>
      )}

      {/* Retry / Launch Market Shared Selector */}
      {(activeTab === 'retry' || activeTab === 'launch') && (
        <form
          onSubmit={activeTab === 'retry' ? handleRetryMarket : handleLaunchMarket}
          className="flex flex-col gap-3"
        >
          {catalogMarkets.length > 0 && (
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1 font-mono">
                Select Existing Market
              </label>
              <select
                value={marketId}
                onChange={(e) => setMarketId(e.target.value)}
                className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
              >
                {catalogMarkets.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.symbol} ({m.slug}) — {m.id}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1 font-mono">
              Market ID (UUID)
            </label>
            <input
              type="text"
              required
              value={marketId}
              onChange={(e) => setMarketId(e.target.value)}
              placeholder="e.g. 6a546f30-22e0-4473-9a8d-04a11ffeec96"
              className="w-full bg-[#0d0e14] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-purple-500/50"
            />
          </div>

          {activeTab === 'retry' ? (
            <div className="text-[11px] text-zinc-400 bg-[#0d0e14] p-3 rounded-lg border border-white/5 font-mono">
              POST /admin/market/:marketId/retry &rarr; Re-dispatches create_market with stored Postgres feeds to engine.
            </div>
          ) : (
            <div className="text-[11px] text-zinc-400 bg-[#0d0e14] p-3 rounded-lg border border-white/5 space-y-1">
              <div className="font-semibold text-white">Launch Sequence:</div>
              <div>1. Re-initializes the market orderbook &amp; feeds in engine.</div>
              <div>2. Syncs Postgres user balances via onramp commands for uninitialized users.</div>
              <div>3. Opens orderbook for live matching once oracle ticks arrive.</div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className={`w-full py-2.5 mt-1 rounded-xl font-bold text-xs transition-all shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer ${
              activeTab === 'launch'
                ? 'bg-emerald-400 hover:bg-emerald-300 text-black'
                : 'bg-purple-600 hover:bg-purple-500 text-white'
            }`}
          >
            {loading
              ? activeTab === 'retry'
                ? 'Retrying Initialization...'
                : 'Launching Market...'
              : activeTab === 'retry'
              ? 'Retry Initialization'
              : 'Launch Market & Seed Balances'}
          </button>
        </form>
      )}
    </div>
  );
};
