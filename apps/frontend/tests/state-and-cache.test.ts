import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import {
  applyUserSnapshotToQueryCache,
  clearPrivateExchangeState,
  logoutAndClearExchangeState,
  mergeLiveMarkets,
} from '../src/hooks/useExchangeQueries';
import {
  createAppQueryClient,
  exchangeKeys,
  getUserIdFromToken,
} from '../src/lib/queryClient';
import {
  disconnectMarketSocket,
  ensureMarketSocketConnected,
  getActiveMarketSocket,
  useMarketStore,
} from '../src/stores/marketStore';
import type { MarketDataClient } from '../src/services/websocket';
import type { UserSnapshotEvent } from '../src/types/exchange';

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = btoa(JSON.stringify(payload));
  return `${header}.${body}.sig`;
}

class FakeMarketDataClient {
  public connectCalls = 0;
  public disconnectCalls = 0;
  public authTokens: Array<string | null> = [];
  public activeMarkets: Array<string | null> = [];
  public watchedLists: string[][] = [];
  private connected = false;
  private onConn?: (connected: boolean) => void;
  private onBook?: (snap: any) => void;
  private onTradeCb?: (trade: any) => void;
  private onUserSnap?: (snap: UserSnapshotEvent) => void;

  connect(opts?: { token?: string | null }) {
    this.connectCalls += 1;
    this.authTokens.push(opts?.token ?? null);
    this.connected = true;
    this.onConn?.(true);
  }
  disconnect() {
    this.disconnectCalls += 1;
    this.connected = false;
    this.onConn?.(false);
  }
  setAuthToken(token: string | null) {
    this.authTokens.push(token);
  }
  setMarket(symbol: string | null) {
    this.activeMarkets.push(symbol);
  }
  setWatchedMarkets(symbols: string[]) {
    this.watchedLists.push(symbols);
  }
  getConnectedStatus() {
    return this.connected;
  }
  onConnectionChange(cb: (connected: boolean) => void) {
    this.onConn = cb;
  }
  onOrderbook(cb: (snap: any) => void) {
    this.onBook = cb;
  }
  onTrade(cb: (trade: any) => void) {
    this.onTradeCb = cb;
  }
  onUserSnapshot(cb: (snap: UserSnapshotEvent) => void) {
    this.onUserSnap = cb;
  }
  emitOrderbook(snap: any) {
    this.onBook?.(snap);
  }
  emitTrade(trade: any) {
    this.onTradeCb?.(trade);
  }
  emitUserSnapshot(snap: UserSnapshotEvent) {
    this.onUserSnap?.(snap);
  }
  emitConnection(connected: boolean) {
    this.connected = connected;
    this.onConn?.(connected);
  }
}

describe('TanStack Query cache and Zustand marketStore integration', () => {
  const storage = new Map<string, string>();
  const originalLocalStorage = (globalThis as any).localStorage;
  const originalWindow = (globalThis as any).window;

  beforeEach(() => {
    storage.clear();
    (globalThis as any).localStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    };
    (globalThis as any).window = {
      dispatchEvent: mock(() => true),
    };
    disconnectMarketSocket();
    useMarketStore.getState().reset();
  });

  afterEach(() => {
    disconnectMarketSocket();
    useMarketStore.getState().reset();
    (globalThis as any).localStorage = originalLocalStorage;
    (globalThis as any).window = originalWindow;
  });

  test('query keys match expected structure and concurrent fetchQuery deduplicates requests', async () => {
    const token = makeFakeJwt({ userId: 'user-42', exp: Math.floor(Date.now() / 1000) + 3600 });
    expect(getUserIdFromToken(token)).toBe('user-42');
    expect(exchangeKeys.authMe(token)).toEqual(['auth', 'me', token]);
    expect(exchangeKeys.markets()).toEqual(['markets']);
    expect(exchangeKeys.account('user-42')).toEqual(['account', 'user-42']);
    expect(exchangeKeys.insuranceFund()).toEqual(['risk', 'insurance-fund']);
    expect(exchangeKeys.liquidations(50)).toEqual(['risk', 'liquidations', 50]);

    const qc = createAppQueryClient();
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return [{ id: 'm1', slug: 'SOL-USDC', symbol: 'SOL_USDC', imageUrl: '' }];
    };

    const [a, b] = await Promise.all([
      qc.fetchQuery({ queryKey: exchangeKeys.markets(), queryFn: fetcher }),
      qc.fetchQuery({ queryKey: exchangeKeys.markets(), queryFn: fetcher }),
    ]);

    expect(calls).toBe(1);
    expect(a).toEqual(b);

    // Subsequent read within staleTime uses cache with zero extra calls
    const c = await qc.fetchQuery({ queryKey: exchangeKeys.markets(), queryFn: fetcher });
    expect(calls).toBe(1);
    expect(c).toEqual(a);
  });

  test('persistent WebSocket stays open across symbol switches and syncs user_snapshot directly into QueryClient', () => {
    const qc = createAppQueryClient();
    const fake = new FakeMarketDataClient();
    let reconnectCount = 0;

    qc.setQueryData(exchangeKeys.account('user-1'), {
      status: 'success',
      user: { id: 'user-1', username: 'alice', email: 'a@b.c' },
      account: {
        userId: 'user-1',
        availableBalance: '100',
        lockedBalance: '0',
        positions: [],
      },
    });

    ensureMarketSocketConnected({
      token: 'tok-1',
      onUserSnapshot: (snap) => applyUserSnapshotToQueryCache(qc, snap),
      onReconnect: () => {
        reconnectCount += 1;
      },
      clientFactory: () => fake as unknown as MarketDataClient,
    });

    // Re-calling ensureMarketSocketConnected does not open a second socket
    ensureMarketSocketConnected({
      token: 'tok-1',
      onUserSnapshot: (snap) => applyUserSnapshotToQueryCache(qc, snap),
      clientFactory: () => fake as unknown as MarketDataClient,
    });

    expect(fake.connectCalls).toBe(1);
    expect(fake.disconnectCalls).toBe(0);
    expect(getActiveMarketSocket()).toBe(fake as any);
    expect(useMarketStore.getState().isWsConnected).toBe(true);
    expect(reconnectCount).toBe(0);

    // Switching routes updates watched and active topics without reconnecting
    useMarketStore.getState().setWatchedSymbols(['SOL_USDC', 'BTC_USDC']);
    useMarketStore.getState().setActiveSymbol('SOL_USDC');
    useMarketStore.getState().setActiveSymbol('BTC_USDC');
    expect(fake.connectCalls).toBe(1);
    expect(fake.activeMarkets).toEqual(['SOL_USDC', 'BTC_USDC']);

    // High-frequency orderbook & trade updates go to Zustand store
    fake.emitOrderbook({
      marketId: 'mkt-1',
      symbol: 'SOL_USDC',
      bids: [{ price: 150, size: 2, total: 2, depthPercent: 100 }],
      asks: [{ price: 151, size: 2, total: 2, depthPercent: 100 }],
      spread: 1,
      spreadPercent: 0.66,
      markPrice: 150.5,
      indexPrice: 150.4,
      isOracleHealthy: true,
      fundingRate: 0.0001,
      fundingPeriodHours: 1,
      nextFundingTime: Date.now() + 60_000,
      maxLeverage: 50,
      lastTradedPrice: 150.5,
    });
    fake.emitTrade({
      id: 't-1',
      symbol: 'SOL_USDC',
      price: 150.6,
      size: 3,
      side: 'buy',
      time: '12:00:00',
      timestampMs: 1_735_400_000_000,
    });

    const state = useMarketStore.getState();
    expect(state.marketStatsBySymbol['SOL_USDC']?.markPrice).toBe(150.5);
    expect(state.orderbookBySymbol['SOL_USDC']?.bids).toHaveLength(1);
    expect(state.tradesBySymbol['SOL_USDC']).toHaveLength(1);
    expect(state.ticksBySymbol['SOL_USDC']).toHaveLength(2);

    const merged = mergeLiveMarkets(
      [{ id: 'mkt-1', slug: 'SOL-USDC', symbol: 'SOL_USDC', imageUrl: '' }],
      state.marketStatsBySymbol
    );
    expect(merged[0]?.markPrice).toBe(150.5);

    // user_snapshot updates QueryClient cache in place
    fake.emitUserSnapshot({
      userId: 'user-1',
      availableBalance: '250.5',
      lockedBalance: '49.5',
      positions: [],
    });
    const updatedAccount = qc.getQueryData<any>(exchangeKeys.account('user-1'));
    expect(updatedAccount.account.availableBalance).toBe('250.5');
    expect(updatedAccount.account.lockedBalance).toBe('49.5');

    // Reconnect after drop fires onReconnect
    fake.emitConnection(false);
    expect(useMarketStore.getState().isWsConnected).toBe(false);
    fake.emitConnection(true);
    expect(reconnectCount).toBe(1);
  });

  test('logout clears QueryClient cache, storage, and Zustand store', () => {
    const qc = createAppQueryClient();
    const fake = new FakeMarketDataClient();
    ensureMarketSocketConnected({
      token: 'tok-1',
      clientFactory: () => fake as unknown as MarketDataClient,
    });

    localStorage.setItem('perps_token', 'tok-1');
    localStorage.setItem('perps_username', 'alice');
    localStorage.setItem('perps_userId', 'user-1');

    qc.setQueryData(exchangeKeys.markets(), [{ id: 'm1', slug: 'SOL-USDC', symbol: 'SOL_USDC', imageUrl: '' }]);
    qc.setQueryData(exchangeKeys.account('user-1'), { account: { userId: 'user-1' } });
    qc.setQueryData(exchangeKeys.liquidations(50), [{ id: 'liq-1' }]);

    useMarketStore.getState().setSelectedPrice(150);
    useMarketStore.getState().addOpenOrder({
      id: 'ord-1',
      marketId: 'm1',
      symbol: 'SOL_USDC',
      type: 'limit',
      side: 'buy',
      price: 150,
      qty: 1,
      filledQty: 0,
      status: 'Open',
      timestamp: '12:00:00',
    });

    // Clear private state preserves public markets cache
    clearPrivateExchangeState(qc);
    expect(qc.getQueryData(exchangeKeys.account('user-1'))).toBeUndefined();
    expect(qc.getQueryData(exchangeKeys.liquidations(50))).toBeUndefined();
    expect(qc.getQueryData(exchangeKeys.markets())).toBeDefined();
    expect(useMarketStore.getState().openOrders).toHaveLength(0);

    // Full logout wipes everything
    logoutAndClearExchangeState(qc);
    expect(localStorage.getItem('perps_token')).toBeNull();
    expect(localStorage.getItem('perps_username')).toBeNull();
    expect(localStorage.getItem('perps_userId')).toBeNull();
    expect(qc.getQueryData(exchangeKeys.markets())).toBeUndefined();
    expect(useMarketStore.getState().selectedPrice).toBeNull();
    expect(useMarketStore.getState().marketStatsBySymbol).toEqual({});
    expect(useMarketStore.getState().orderbookBySymbol).toEqual({});
    expect(useMarketStore.getState().tradesBySymbol).toEqual({});
    expect(fake.authTokens[fake.authTokens.length - 1]).toBeNull();
  });

  test('deduplicates REST and WebSocket trades by id and preserves 24h sparkline history', () => {
    useMarketStore.getState().ingestTrade({
      id: 't-live-2',
      symbol: 'SOL_USDC',
      price: 60.5,
      size: 2,
      side: 'buy',
      time: '12:00:05',
      timestampMs: 1_735_400_005_000,
    });
    // Duplicate WS delivery is ignored
    useMarketStore.getState().ingestTrade({
      id: 't-live-2',
      symbol: 'SOL_USDC',
      price: 60.5,
      size: 2,
      side: 'buy',
      time: '12:00:05',
      timestampMs: 1_735_400_005_000,
    });

    expect(useMarketStore.getState().tradesBySymbol['SOL_USDC']).toHaveLength(1);
    expect(useMarketStore.getState().ticksBySymbol['SOL_USDC']).toHaveLength(1);

    // REST hydration merges older trade and skips overlapping t-live-2
    useMarketStore.getState().hydrateTrades('SOL_USDC', [
      {
        id: 't-live-2',
        symbol: 'SOL_USDC',
        price: 60.5,
        size: 2,
        side: 'buy',
        time: '12:00:05',
        timestampMs: 1_735_400_005_000,
      },
      {
        id: 't-old-1',
        symbol: 'SOL_USDC',
        price: 59.8,
        size: 5,
        side: 'sell',
        time: '11:59:50',
        timestampMs: 1_735_399_990_000,
      },
    ]);

    expect(useMarketStore.getState().tradesBySymbol['SOL_USDC']?.map((t) => t.id)).toEqual([
      't-live-2',
      't-old-1',
    ]);

    useMarketStore.getState().ingestOrderbook({
      marketId: 'mkt-sol',
      symbol: 'SOL_USDC',
      bids: [],
      asks: [],
      spread: 0,
      spreadPercent: 0,
      markPrice: 61.2,
      indexPrice: 61.1,
      isOracleHealthy: true,
      fundingRate: 0.0001,
      fundingPeriodHours: 1,
      nextFundingTime: null,
      maxLeverage: 50,
      lastTradedPrice: 60.5,
    });

    const merged = mergeLiveMarkets(
      [
        {
          id: 'mkt-sol',
          slug: 'SOL-USDC',
          symbol: 'SOL_USDC',
          imageUrl: '',
          priceHistory: [55, 57, 59, 60],
          change24h: 9.09,
          volume24h: 120,
        },
      ],
      useMarketStore.getState().marketStatsBySymbol
    );

    expect(merged[0]?.priceHistory).toEqual([55, 57, 59, 61.2]);
    expect(merged[0]?.change24h).toBe(9.09);
    expect(merged[0]?.volume24h).toBe(120);
  });
});
