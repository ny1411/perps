import { SegmentedControl, SelectMenu, WakeSlider } from "./ui/interactions";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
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
  Plus,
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
}) => {
  const [activeTab, setActiveTab] = useState<'create' | 'retry' | 'launch'>('create');
  const [selectedPreset, setSelectedPreset] = useState<PresetKey | null>('SOL');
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
    setSelectedPreset(preset);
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
      setError('Enter your admin key.');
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
      setError('Enter your admin key.');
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
      setError('Enter your admin key.');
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

  const tabLabels = { create: 'Create market', retry: 'Retry setup', launch: 'Launch market' } as const;

  return (
    <div className="admin-console text-white font-sans">
      <header className="mb-6 pr-10">
        <h2 className="text-lg font-semibold">Market control</h2>
      </header>

      <div className="mb-5">
        <label htmlFor="admin-key" className="mb-2 block text-xs text-zinc-400">Admin key</label>
        <Input id="admin-key" type="password" autoComplete="off" value={adminSecret}
          onChange={(e) => setAdminSecret(e.target.value)} placeholder="Enter admin key" disabled={loading} />
      </div>

      <div className="mb-5" aria-label="Market actions">
        <SegmentedControl values={Object.values(tabLabels)} value={tabLabels[activeTab]}
          onChange={(label) => {
            if (loading) return;
            const tab = (Object.keys(tabLabels) as Array<keyof typeof tabLabels>).find((key) => tabLabels[key] === label)!;
            setActiveTab(tab);
            setError(null);
            setSuccessMsg(null);
            setLastCreatedId(null);
          }} />
      </div>

      {error && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div role="status" className="mb-4 space-y-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3 text-xs text-emerald-400">
          <div className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0" /><span>{successMsg}</span></div>
          {lastCreatedId && (
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-zinc-300">{lastCreatedId}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => handleCopyId(lastCreatedId)} className="gap-1">
                {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Copied' : 'Copy ID'}
              </Button>
            </div>
          )}
        </div>
      )}

      {activeTab === 'create' && (
        <form onSubmit={handleCreateMarket} className="space-y-5" onInvalidCapture={(e) => {
          const details = (e.target as HTMLElement).closest('details');
          if (details) details.open = true;
        }}>
          <fieldset disabled={loading} className="min-w-0 space-y-5">
            <div>
              <span className="mb-2 block text-xs text-zinc-400">Market preset</span>
              <div className="grid grid-cols-3 gap-2">
                {(['SOL', 'BTC', 'ETH'] as const).map((preset) => (
                  <Button key={preset} type="button" variant={selectedPreset === preset ? 'secondary' : 'outline'}
                    aria-pressed={selectedPreset === preset} className="px-2 text-xs" onClick={() => loadPreset(preset)}>{preset}-USDC</Button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="market-slug" className="mb-2 block text-xs text-zinc-400">Market name</label>
              <Input id="market-slug" required value={slug} placeholder="SOL-USDC"
                onChange={(e) => { setSlug(e.target.value); setSelectedPreset(null); }} />
            </div>

            <section className="space-y-3" aria-labelledby="feed-heading">
              <div className="flex items-center justify-between gap-2">
                <h3 id="feed-heading" className="text-sm font-medium">Price feeds</h3>
                <span className={`text-xs ${weightSumValid ? 'text-zinc-400' : 'text-red-400'}`}>{Number(totalWeight.toFixed(2))}% total</span>
              </div>
              {feeds.map((feed, idx) => (
                <div key={idx} className="space-y-2 rounded-xl border border-white/10 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SelectMenu aria-label={`Price feed ${idx + 1} exchange`} value={feed.exchange} disabled={loading}
                      onChange={(e) => updateFeed(idx, { exchange: e.target.value as ExchangeId })}>
                      <option value="binance">Binance</option>
                      <option value="backpack">Backpack</option>
                    </SelectMenu>
                    <div className="flex items-center gap-1.5">
                      <Input type="number" aria-label={`Price feed ${idx + 1} weight (%)`} min="0.01" max="100" step="any" required
                        value={feed.weight} onChange={(e) => updateFeed(idx, { weight: parseFloat(e.target.value) || 0 })}
                        className="w-20 text-right" />
                      <span className="text-xs text-zinc-400">%</span>
                      {feeds.length > 1 && (
                        <Button type="button" size="icon" variant="ghost" aria-label={`Remove price feed ${idx + 1}`}
                          onClick={() => removeFeedRow(idx)}><Trash2 size={15} /></Button>
                      )}
                    </div>
                  </div>
                  <WakeSlider value={feed.weight} min={1} max={100}
                    label={`Price feed ${idx + 1} weight`} onChange={(weight) => updateFeed(idx, { weight })} />
                </div>
              ))}
              {!weightSumValid && <p className="text-xs text-red-400">Feed weights must add up to 100%.</p>}
              {feeds.length < 2 && (
                <Button type="button" variant="ghost" size="sm" onClick={addFeedRow} className="gap-1.5"><Plus size={14} />Add feed</Button>
              )}
            </section>

            <details className="rounded-xl border border-white/10 p-3">
              <summary className="cursor-pointer text-xs text-zinc-400">Advanced settings</summary>
              <div className="mt-4 space-y-4">
                <div>
                  <label htmlFor="market-symbol" className="mb-2 block text-xs text-zinc-400">Market symbol</label>
                  <Input id="market-symbol" required pattern="[A-Za-z0-9_-]+" value={symbol}
                    onChange={(e) => { setSymbol(e.target.value); setSelectedPreset(null); }} />
                </div>
                <div>
                  <label htmlFor="market-image" className="mb-2 block text-xs text-zinc-400">Image URL</label>
                  <Input id="market-image" type="url" required value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} />
                </div>
                {feeds.map((feed, idx) => (
                  <div key={idx} className="space-y-3 border-t border-white/10 pt-3">
                    <h4 className="text-xs font-medium">{EXCHANGE_FEED_SPECS[feed.exchange].name}</h4>
                    <div>
                      <label htmlFor={`feed-http-${idx}`} className="mb-2 block text-xs text-zinc-400">HTTPS URL</label>
                      <Input id={`feed-http-${idx}`} type="url" required value={feed.httpsURL}
                        onChange={(e) => updateFeed(idx, { httpsURL: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor={`feed-ws-${idx}`} className="mb-2 block text-xs text-zinc-400">WebSocket URL</label>
                      <Input id={`feed-ws-${idx}`} required value={feed.wssURL}
                        onChange={(e) => updateFeed(idx, { wssURL: e.target.value })} />
                    </div>
                  </div>
                ))}
              </div>
            </details>
          </fieldset>
          <Button type="submit" disabled={loading || !weightSumValid} className="w-full">
            {loading ? 'Creating market...' : 'Create market'}
          </Button>
        </form>
      )}

      {(activeTab === 'retry' || activeTab === 'launch') && (
        <form onSubmit={activeTab === 'retry' ? handleRetryMarket : handleLaunchMarket} className="space-y-4">
          {catalogMarkets.length > 0 ? (
            <>
              <div>
                <label htmlFor="existing-market" className="mb-2 block text-xs text-zinc-400">Market</label>
                <SelectMenu id="existing-market" aria-label="Existing market" value={marketId} disabled={loading}
                  onChange={(e) => setMarketId(e.target.value)} className="w-full">
                  {catalogMarkets.map((market) => <option key={market.id} value={market.id}>{market.slug}</option>)}
                </SelectMenu>
              </div>
              <details>
                <summary className="cursor-pointer text-xs text-zinc-400">Enter market ID manually</summary>
                <Input aria-label="Market ID" value={marketId} required disabled={loading} className="mt-3"
                  onChange={(e) => setMarketId(e.target.value)} />
              </details>
            </>
          ) : (
            <div>
              <label htmlFor="market-id" className="mb-2 block text-xs text-zinc-400">Market ID</label>
              <Input id="market-id" required value={marketId} disabled={loading}
                onChange={(e) => setMarketId(e.target.value)} placeholder="Enter market ID" />
            </div>
          )}
          {activeTab === 'launch' && <p className="text-xs text-zinc-400">Launch this market and initialize user balances.</p>}
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? activeTab === 'retry' ? 'Retrying setup...' : 'Launching market...' : tabLabels[activeTab]}
          </Button>
        </form>
      )}
    </div>
  );
};
