export type ExchangeId = 'binance' | 'backpack';

export type MarketFeedConfig = {
  exchange: ExchangeId;
  weight: number;
  httpsURL: string;
  wssURL: string;
};

export type OrderTimeInForce = 'gtc' | 'ioc' | 'fok';

export interface MarketInfo {
  id: string;
  slug?: string;
  imageUrl?: string;
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  markPrice: number;
  indexPrice: number;
  lastTradedPrice?: number | null;
  isOracleHealthy?: boolean;
  fundingRate: number;
  fundingPeriodHours?: number;
  fundingCountdown: string;
  nextFundingTime?: number | null;
  maxLeverage: number;
  stepSize: number;
  tickSize: number;
  priceHistory?: number[];
  change24h?: number | null;
  volume24h?: number;
}

export interface MarketCatalogItem {
  id: string;
  slug: string;
  symbol: string;
  imageUrl: string;
  priceHistory?: number[];
  change24h?: number | null;
  volume24h?: number;
}

export interface EnginePosition {
  userId: string;
  marketId: string;
  symbol: string;
  side: 'long' | 'short';
  qty: string;
  entryPrice: string;
  margin: string;
  leverage: string;
  realizedPnl: string;
  cumulativeFunding?: string;
  markPrice: string | null;
  unrealizedPnl: string;
}

export interface InsuranceFundSnapshot {
  balance: string;
  highWaterMark: string;
  adlThresholdRatio: string;
  totalTradingFeeInflows: string;
  totalLiquidationFees: string;
  totalBankruptcySurpluses: string;
  totalBadDebtPaid: string;
  totalAdlOffset: string;
  adlTriggerCount: number;
  liquidationCount: number;
  vaultPositionCount: number;
}

export interface AdlMatchRecord {
  userId: string;
  side: 'long' | 'short';
  qty: string;
  price: string;
  pnlPercent: string;
  effectiveLeverage: string;
  adlRanking: string;
  realizedPnl: string;
}

export interface LiquidationRecord {
  id: string;
  marketId: string;
  symbol: string;
  userId: string;
  side: 'long' | 'short';
  qty: string;
  entryPrice: string;
  markPrice: string;
  liquidationPrice: string;
  bankruptcyPrice: string;
  bookFilledQty: string;
  backstopQty: string;
  adlQty: string;
  liquidationFee: string;
  bankruptcySurplus: string;
  badDebt: string;
  adlMatches: AdlMatchRecord[];
  reason: 'mark_price' | 'funding_shortfall' | 'margin_exhausted' | 'order_fill';
  timestamp: number;
}

export interface UserSnapshotEvent {
  userId: string;
  availableBalance: string;
  lockedBalance: string;
  positions: EnginePosition[];
}

export function marketCatalogItemToInfo(item: MarketCatalogItem): MarketInfo {
  const [baseAsset = item.symbol, quoteAsset = 'USDC'] = item.symbol.split(/[_-]/);
  return {
    id: item.id,
    slug: item.slug,
    symbol: item.symbol,
    imageUrl: item.imageUrl,
    baseAsset,
    quoteAsset,
    markPrice: 0,
    indexPrice: 0,
    lastTradedPrice: null,
    isOracleHealthy: undefined,
    fundingRate: 0,
    fundingPeriodHours: 1,
    fundingCountdown: '--:--',
    nextFundingTime: null,
    maxLeverage: 50,
    stepSize: 0.01,
    tickSize: 0.01,
    priceHistory: Array.isArray(item.priceHistory) ? item.priceHistory : [],
    change24h: item.change24h ?? null,
    volume24h: item.volume24h ?? 0,
  };
}

export function parseTradeTimestampMs(rawTime: unknown): number {
  if (typeof rawTime === 'string' && rawTime.trim()) {
    const parsed = Date.parse(rawTime);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  if (typeof rawTime === 'number' && Number.isFinite(rawTime)) {
    return rawTime;
  }
  return Date.now();
}

export function formatTradeTime(rawTime: unknown, timestampMs: number): string {
  if (typeof rawTime === 'string' && rawTime.trim() && !Number.isFinite(Date.parse(rawTime))) {
    return rawTime;
  }
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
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
  existing: MarketInfo[],
  catalog: MarketCatalogItem[],
): MarketInfo[] {
  const byId = new Map(existing.map((m) => [m.id, m]));
  return catalog.map((item) => {
    const prev = byId.get(item.id);
    const base = marketCatalogItemToInfo(item);
    if (!prev) return base;
    return {
      ...base,
      markPrice: prev.markPrice,
      indexPrice: prev.indexPrice,
      lastTradedPrice: prev.lastTradedPrice,
      isOracleHealthy: prev.isOracleHealthy,
      fundingRate: prev.fundingRate,
      fundingPeriodHours: prev.fundingPeriodHours,
      fundingCountdown: prev.fundingCountdown,
      nextFundingTime: prev.nextFundingTime,
      maxLeverage: prev.maxLeverage,
      priceHistory: prev.priceHistory,
    };
  });
}

export function getPricePrecision(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 2;
  if (price >= 1000) return 2;
  if (price >= 10) return 2;
  if (price >= 1) return 4;
  return 6;
}

export function formatPrice(price: number | null | undefined): string {
  if (price == null || !Number.isFinite(price) || price <= 0) return '—';
  const decimals = getPricePrecision(price);
  return price.toLocaleString(undefined, {
    minimumFractionDigits: Math.min(2, decimals),
    maximumFractionDigits: decimals,
  });
}

export function formatSize(size: number | null | undefined): string {
  if (size == null || !Number.isFinite(size)) return '0.00';
  const abs = Math.abs(size);
  const decimals = abs >= 100 ? 2 : abs >= 1 ? 3 : 4;
  return size.toFixed(decimals);
}

export function formatUsd(value: number | null | undefined, signed = false): string {
  if (value == null || !Number.isFinite(value)) return '$0.00';
  const absFormatted = Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) {
    return `${value >= 0 ? '+' : '-'}$${absFormatted}`;
  }
  return `${value < 0 ? '-' : ''}$${absFormatted}`;
}

/**
 * Matches engine/backend Hyperliquid isolated-margin liquidation formula:
 * l = 1 / (2 * maxLeverage), MA = margin + uPnl - l * qty * mark, P_liq = P - side * MA / (Q * (1 - l * side))
 */
export function computeHyperliquidRisk(params: {
  side: 'long' | 'short';
  qty: number;
  entryPrice: number;
  isolatedMargin: number;
  markPrice: number;
  maxLeverage?: number;
}): {
  liquidationPrice: number;
  bankruptcyPrice: number;
  maintenanceMargin: number;
  marginAvailable: number;
} {
  const { side, qty, entryPrice, isolatedMargin, markPrice, maxLeverage = 50 } = params;
  if (qty <= 0 || entryPrice <= 0 || markPrice <= 0 || maxLeverage <= 0) {
    return {
      liquidationPrice: 0,
      bankruptcyPrice: 0,
      maintenanceMargin: 0,
      marginAvailable: 0,
    };
  }
  const sideNum = side === 'long' ? 1 : -1;
  const l = 1 / (2 * maxLeverage);
  const uPnl = (side === 'long' ? markPrice - entryPrice : entryPrice - markPrice) * qty;
  const accountValue = isolatedMargin + uPnl;
  const maintenanceMargin = qty * markPrice * l;
  const marginAvailable = accountValue - maintenanceMargin;
  const denom = qty * (1 - l * sideNum);
  const rawLiq = denom > 0 ? markPrice - (marginAvailable * sideNum) / denom : 0;
  const bankruptcyPrice = Math.max(0, entryPrice - (isolatedMargin * sideNum) / qty);
  return {
    liquidationPrice: Math.max(0, rawLiq),
    bankruptcyPrice,
    maintenanceMargin,
    marginAvailable,
  };
}

export function mapEnginePositionToPosition(
  pos: EnginePosition,
  fallbackMaxLeverage = 50,
): Position {
  const size = parseFloat(pos.qty) || 0;
  const entryPrice = parseFloat(pos.entryPrice) || 0;
  const margin = parseFloat(pos.margin) || 0;
  const leverage = parseFloat(pos.leverage) || 1;
  const markPrice = pos.markPrice !== null ? parseFloat(pos.markPrice) || entryPrice : entryPrice;
  const pnl = parseFloat(pos.unrealizedPnl) || 0;
  const realizedPnl = parseFloat(pos.realizedPnl) || 0;
  const cumulativeFunding = parseFloat(pos.cumulativeFunding ?? '0') || 0;
  const pnlPercent = margin > 0 ? (pnl / margin) * 100 : 0;
  const risk = computeHyperliquidRisk({
    side: pos.side,
    qty: size,
    entryPrice,
    isolatedMargin: margin,
    markPrice,
    maxLeverage: fallbackMaxLeverage,
  });

  return {
    id: `${pos.userId}:${pos.marketId}`,
    marketId: pos.marketId,
    symbol: pos.symbol,
    side: pos.side,
    size,
    entryPrice,
    markPrice,
    liquidationPrice: risk.liquidationPrice,
    bankruptcyPrice: risk.bankruptcyPrice,
    margin,
    leverage,
    pnl,
    pnlPercent,
    realizedPnl,
    cumulativeFunding,
  };
}

export interface OrderbookLevel {
  price: number;
  size: number;
  total: number;
  depthPercent: number;
}

export interface OrderbookSnapshot {
  marketId: string;
  symbol?: string;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  spread: number;
  spreadPercent: number;
  markPrice: number | null;
  indexPrice?: number | null;
  isOracleHealthy?: boolean;
  fundingRate?: number | null;
  fundingPeriodHours?: number | null;
  nextFundingTime?: number | null;
  maxLeverage?: number | null;
  lastTradedPrice: number | null;
}

export interface Trade {
  id: string;
  marketId?: string;
  symbol?: string;
  price: number;
  size: number;
  side: 'buy' | 'sell';
  time: string;
  timestampMs?: number;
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
  bankruptcyPrice?: number;
  margin: number;
  leverage: number;
  pnl: number;
  pnlPercent: number;
  realizedPnl?: number;
  cumulativeFunding?: number;
}

export interface OpenOrder {
  id: string;
  marketId: string;
  symbol: string;
  type: 'limit' | 'market';
  timeInForce?: OrderTimeInForce;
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
