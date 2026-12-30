import { create } from 'zustand';
import type { ChartTick } from '../lib/chartUtils';
import { MarketDataClient } from '../services/websocket';
import type {
  OpenOrder,
  OrderbookSnapshot,
  Trade,
  UserSnapshotEvent,
} from '../types/exchange';

export interface LiveMarketStats {
  marketId?: string;
  symbol: string;
  markPrice: number | null;
  indexPrice: number | null;
  lastTradedPrice: number | null;
  isOracleHealthy?: boolean;
  fundingRate: number | null;
  fundingPeriodHours: number | null;
  nextFundingTime: number | null;
  maxLeverage: number | null;
  priceHistory: number[];
}

export interface MarketStoreState {
  isWsConnected: boolean;
  activeSymbol: string | null;
  watchedSymbols: string[];
  orderbookBySymbol: Record<string, OrderbookSnapshot>;
  tradesBySymbol: Record<string, Trade[]>;
  marketStatsBySymbol: Record<string, LiveMarketStats>;
  ticksBySymbol: Record<string, ChartTick[]>;
  selectedPrice: number | null;
  openOrders: OpenOrder[];
}

export interface MarketStoreActions {
  setWsConnected: (connected: boolean) => void;
  setActiveSymbol: (symbol: string | null) => void;
  setWatchedSymbols: (symbols: string[]) => void;
  setSelectedPrice: (price: number | null) => void;
  ingestOrderbook: (snapshot: OrderbookSnapshot, nowMs?: number) => void;
  ingestTrade: (trade: Trade) => void;
  hydrateTrades: (symbol: string, trades: readonly Trade[]) => void;
  addOpenOrder: (order: OpenOrder) => void;
  removeOpenOrder: (orderId: string) => void;
  clearSessionOrders: () => void;
  reset: () => void;
}

export type MarketStore = MarketStoreState & MarketStoreActions;

const MAX_TRADES_PER_SYMBOL = 50;
const MAX_TICKS_PER_SYMBOL = 2000;
const MAX_PRICE_HISTORY = 24;

const initialMarketState: MarketStoreState = {
  isWsConnected: false,
  activeSymbol: null,
  watchedSymbols: [],
  orderbookBySymbol: {},
  tradesBySymbol: {},
  marketStatsBySymbol: {},
  ticksBySymbol: {},
  selectedPrice: null,
  openOrders: [],
};

let sharedClient: MarketDataClient | null = null;
let hasConnectedOnce = false;
let currentUserSnapshotHandler: ((snapshot: UserSnapshotEvent) => void) | null = null;
let currentReconnectHandler: (() => void) | null = null;

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export const useMarketStore = create<MarketStore>()((set, get) => ({
  ...initialMarketState,

  setWsConnected: (connected) => {
    if (get().isWsConnected === connected) return;
    set({ isWsConnected: connected });
  },

  setActiveSymbol: (symbol) => {
    const normalized = symbol ? symbol : null;
    if (get().activeSymbol !== normalized) {
      set({ activeSymbol: normalized, selectedPrice: null });
    }
    sharedClient?.setMarket(normalized);
  },

  setWatchedSymbols: (symbols) => {
    const unique = [...new Set(symbols.filter(Boolean))].sort();
    if (!arraysEqual(get().watchedSymbols, unique)) {
      set({ watchedSymbols: unique });
    }
    sharedClient?.setWatchedMarkets(unique);
  },

  setSelectedPrice: (price) => {
    set({ selectedPrice: price });
  },

  ingestOrderbook: (snapshot, nowMs = Date.now()) => {
    const symbolKey = snapshot.symbol || snapshot.marketId;
    if (!symbolKey) return;

    set((state) => {
      const prevStats = state.marketStatsBySymbol[symbolKey];
      const nextMark =
        snapshot.markPrice !== null && snapshot.markPrice > 0
          ? snapshot.markPrice
          : prevStats?.markPrice ?? null;
      const prevHistory = prevStats?.priceHistory ?? [];
      const nextHistory =
        snapshot.markPrice !== null && snapshot.markPrice > 0
          ? [...prevHistory.slice(-(MAX_PRICE_HISTORY - 1)), snapshot.markPrice]
          : prevHistory;

      const prevTicks = state.ticksBySymbol[symbolKey] ?? [];
      const nextTicks =
        snapshot.markPrice !== null && snapshot.markPrice > 0
          ? [
              ...prevTicks.slice(-(MAX_TICKS_PER_SYMBOL - 1)),
              { timeMs: nowMs, price: snapshot.markPrice, volume: 0 },
            ]
          : prevTicks;

      return {
        orderbookBySymbol: {
          ...state.orderbookBySymbol,
          [symbolKey]: snapshot,
        },
        marketStatsBySymbol: {
          ...state.marketStatsBySymbol,
          [symbolKey]: {
            marketId: snapshot.marketId || prevStats?.marketId,
            symbol: symbolKey,
            markPrice: nextMark,
            indexPrice: snapshot.indexPrice ?? prevStats?.indexPrice ?? null,
            lastTradedPrice:
              snapshot.lastTradedPrice ?? prevStats?.lastTradedPrice ?? null,
            isOracleHealthy:
              snapshot.isOracleHealthy ?? prevStats?.isOracleHealthy,
            fundingRate: snapshot.fundingRate ?? prevStats?.fundingRate ?? null,
            fundingPeriodHours:
              snapshot.fundingPeriodHours ??
              prevStats?.fundingPeriodHours ??
              null,
            nextFundingTime:
              snapshot.nextFundingTime ?? prevStats?.nextFundingTime ?? null,
            maxLeverage: snapshot.maxLeverage ?? prevStats?.maxLeverage ?? null,
            priceHistory: nextHistory,
          },
        },
        ticksBySymbol:
          nextTicks === prevTicks
            ? state.ticksBySymbol
            : {
                ...state.ticksBySymbol,
                [symbolKey]: nextTicks,
              },
      };
    });
  },

  ingestTrade: (trade) => {
    const symbolKey = trade.symbol || get().activeSymbol;
    if (!symbolKey) return;

    const tickTimeMs = trade.timestampMs ?? Date.now();

    set((state) => {
      const prevTrades = state.tradesBySymbol[symbolKey] ?? [];
      if (prevTrades.some((existing) => existing.id === trade.id)) {
        return state;
      }
      const nextTrades = [trade, ...prevTrades].slice(0, MAX_TRADES_PER_SYMBOL);
      const prevTicks = state.ticksBySymbol[symbolKey] ?? [];
      const nextTicks = [
        ...prevTicks.slice(-(MAX_TICKS_PER_SYMBOL - 1)),
        { timeMs: tickTimeMs, price: trade.price, volume: trade.size },
      ];

      return {
        tradesBySymbol: {
          ...state.tradesBySymbol,
          [symbolKey]: nextTrades,
        },
        ticksBySymbol: {
          ...state.ticksBySymbol,
          [symbolKey]: nextTicks,
        },
      };
    });
  },

  hydrateTrades: (symbol, trades) => {
    if (!symbol || trades.length === 0) return;

    set((state) => {
      const prevTrades = state.tradesBySymbol[symbol] ?? [];
      const byId = new Map<string, Trade>();
      for (const existing of prevTrades) {
        byId.set(existing.id, existing);
      }
      for (const incoming of trades) {
        if (!byId.has(incoming.id)) {
          byId.set(incoming.id, incoming);
        }
      }

      const merged = [...byId.values()]
        .sort((a, b) => (b.timestampMs ?? 0) - (a.timestampMs ?? 0))
        .slice(0, MAX_TRADES_PER_SYMBOL);

      return {
        tradesBySymbol: {
          ...state.tradesBySymbol,
          [symbol]: merged,
        },
      };
    });
  },

  addOpenOrder: (order) => {
    set((state) => ({
      openOrders: [order, ...state.openOrders],
    }));
  },

  removeOpenOrder: (orderId) => {
    set((state) => ({
      openOrders: state.openOrders.filter((o) => o.id !== orderId),
    }));
  },

  clearSessionOrders: () => {
    set({ openOrders: [] });
  },

  reset: () => {
    sharedClient?.setAuthToken(null);
    sharedClient?.setMarket(null);
    sharedClient?.setWatchedMarkets([]);
    set({
      ...initialMarketState,
      isWsConnected: sharedClient?.getConnectedStatus() ?? false,
    });
  },
}));

export function ensureMarketSocketConnected(options: {
  token: string | null;
  onUserSnapshot?: (snapshot: UserSnapshotEvent) => void;
  onReconnect?: () => void;
  clientFactory?: () => MarketDataClient;
}): MarketDataClient {
  if (options.onUserSnapshot !== undefined) {
    currentUserSnapshotHandler = options.onUserSnapshot;
  }
  if (options.onReconnect !== undefined) {
    currentReconnectHandler = options.onReconnect;
  }

  if (!sharedClient) {
    sharedClient = options.clientFactory
      ? options.clientFactory()
      : new MarketDataClient();

    sharedClient.onConnectionChange((connected) => {
      const wasConnectedBefore = hasConnectedOnce;
      if (connected) {
        hasConnectedOnce = true;
      }
      useMarketStore.getState().setWsConnected(connected);
      if (connected && wasConnectedBefore) {
        currentReconnectHandler?.();
      }
    });

    sharedClient.onOrderbook((snapshot) => {
      useMarketStore.getState().ingestOrderbook(snapshot);
    });

    sharedClient.onTrade((trade) => {
      useMarketStore.getState().ingestTrade(trade);
    });

    sharedClient.onUserSnapshot((snapshot) => {
      currentUserSnapshotHandler?.(snapshot);
    });

    const { activeSymbol, watchedSymbols } = useMarketStore.getState();
    sharedClient.connect({
      marketSymbol: activeSymbol ?? undefined,
      watchSymbols: watchedSymbols,
      token: options.token,
    });
  } else {
    sharedClient.setAuthToken(options.token);
  }

  return sharedClient;
}

export function updateMarketSocketAuth(token: string | null): void {
  sharedClient?.setAuthToken(token);
}

export function disconnectMarketSocket(): void {
  if (sharedClient) {
    sharedClient.disconnect();
    sharedClient = null;
  }
  hasConnectedOnce = false;
  currentUserSnapshotHandler = null;
  currentReconnectHandler = null;
  useMarketStore.getState().setWsConnected(false);
}

export function getActiveMarketSocket(): MarketDataClient | null {
  return sharedClient;
}
