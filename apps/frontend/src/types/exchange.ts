export interface MarketInfo {
  id: string;
  slug?: string;
  imageUrl?: string;
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  markPrice: number;
  indexPrice: number;
  change24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  fundingRate: number; // e.g. 0.0001 = 0.01%
  fundingCountdown: string; // e.g. "45:18"
  openInterest: number;
  maxLeverage: number;
  stepSize: number;
  tickSize: number;
}

export interface MarketCatalogItem {
  id: string;
  slug: string;
  symbol: string;
  imageUrl: string;
}

export function marketCatalogItemToInfo(item: MarketCatalogItem): MarketInfo {
  const [baseAsset = item.symbol, quoteAsset = ''] = item.symbol.split(/[_-]/);
  return {
    id: item.id,
    slug: item.slug,
    symbol: item.symbol,
    imageUrl: item.imageUrl,
    baseAsset,
    quoteAsset,
    // The dashboard endpoint returns configuration; live metrics arrive over WS.
    markPrice: 0,
    indexPrice: 0,
    change24h: 0,
    high24h: 0,
    low24h: 0,
    volume24h: 0,
    fundingRate: 0,
    fundingCountdown: '--:--',
    openInterest: 0,
    maxLeverage: 50,
    stepSize: 0.01,
    tickSize: 0.01,
  };
}

export function formatFundingCountdown(
  nextFundingTimeMs: number | null | undefined,
  nowMs = Date.now(),
): string {
  if (nextFundingTimeMs == null || !Number.isFinite(nextFundingTimeMs)) {
    return '--:--';
  }
  const totalSeconds = Math.max(0, Math.floor((nextFundingTimeMs - nowMs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function mergeMarketCatalog(
  fallback: MarketInfo[],
  catalog: MarketCatalogItem[],
): MarketInfo[] {
  const catalogMarkets = catalog.map(marketCatalogItemToInfo);
  const catalogIds = new Set(catalogMarkets.map((market) => market.id));
  return [...catalogMarkets, ...fallback.filter((market) => !catalogIds.has(market.id))];
}

export interface OrderbookLevel {
  price: number;
  size: number;
  total: number;
  depthPercent: number;
}

export interface OrderbookSnapshot {
  marketId: string;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  spread: number;
  spreadPercent: number;
  markPrice: number | null;
  indexPrice?: number | null;
  fundingRate?: number | null;
  nextFundingTime?: number | null;
  maxLeverage?: number | null;
  lastTradedPrice: number;
}

export interface Trade {
  id: string;
  price: number;
  size: number;
  side: 'buy' | 'sell';
  time: string;
}

export interface Position {
  id: string;
  marketId: string;
  symbol: string;
  side: 'long' | 'short';
  size: number;
  entryPrice: number;
  markPrice: number;
  liquidationPrice: number;
  margin: number;
  leverage: number;
  pnl: number;
  pnlPercent: number;
}

export interface OpenOrder {
  id: string;
  marketId: string;
  symbol: string;
  type: 'limit' | 'market';
  side: 'buy' | 'sell';
  price: number;
  qty: number;
  filledQty: number;
  status: 'Open' | 'PartiallyFilled' | 'Filled';
  timestamp: string;
}

export interface UserBalance {
  currency: string;
  total: number;
  available: number;
  locked: number;
}

export interface UserSession {
  token: string | null;
  userId: string | null;
  username: string | null;
  balance: number;
  availableMargin: number;
  lockedMargin: number;
}
