export interface MarketInfo {
  id: string;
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
