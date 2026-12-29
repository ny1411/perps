import type { OrderbookSnapshot, Trade, UserSnapshotEvent } from '../types/exchange';

function resolveDefaultWsUrl(): string {
  const configured = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_WS_URL;

  if (!configured) {
    return 'ws://localhost:8080';
  }

  // Allow relative paths such as "/ws" when deployed behind NGINX on the same host.
  if (configured.startsWith('/') && typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${configured}`;
  }

  return configured;
}

const DEFAULT_WS_URL = resolveDefaultWsUrl();

function parseOptionalNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseTradeTimestampMs(rawTime: unknown): number {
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

function formatTradeTime(rawTime: unknown, timestampMs: number): string {
  if (typeof rawTime === 'string' && rawTime.trim() && !Number.isFinite(Date.parse(rawTime))) {
    return rawTime;
  }
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export class MarketDataClient {
  private ws: WebSocket | null = null;
  private url: string;
  private token: string | null = null;
  private isConnected = false;
  private isAuthenticated = false;
  private manuallyClosed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private activeSymbol: string | null = null;
  private watchedDepthSymbols = new Set<string>();
  private subscribedTopics = new Set<string>();

  private onOrderbookCallback: ((data: OrderbookSnapshot) => void) | null = null;
  private onTradeCallback: ((trade: Trade) => void) | null = null;
  private onUserSnapshotCallback: ((snapshot: UserSnapshotEvent) => void) | null = null;
  private onConnectionChangeCallback: ((connected: boolean) => void) | null = null;
  private onErrorCallback: ((message: string) => void) | null = null;

  constructor(url: string = DEFAULT_WS_URL) {
    this.url = url;
  }

  public connect(options?: {
    marketSymbol?: string;
    watchSymbols?: string[];
    token?: string | null;
  }) {
    this.manuallyClosed = false;
    if (options?.marketSymbol) {
      this.activeSymbol = options.marketSymbol;
    }
    if (options?.watchSymbols) {
      this.watchedDepthSymbols = new Set(options.watchSymbols.filter(Boolean));
    }
    if (options?.token !== undefined) {
      this.token = options.token;
    }

    this.openSocket();
  }

  public setAuthToken(token: string | null) {
    if (this.token === token) return;
    this.token = token;
    this.isAuthenticated = false;

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    if (this.subscribedTopics.has('balance')) {
      this.sendFrame({ method: 'UNSUBSCRIBE', params: ['balance'], id: Date.now() });
      this.subscribedTopics.delete('balance');
    }

    if (token) {
      this.sendFrame({ method: 'AUTH', token, id: Date.now() });
    }
  }

  public setMarket(marketSymbol: string | null) {
    this.activeSymbol = marketSymbol;
    this.syncSubscriptions();
  }

  public setWatchedMarkets(symbols: string[]) {
    this.watchedDepthSymbols = new Set(symbols.filter(Boolean));
    this.syncSubscriptions();
  }

  public onOrderbook(cb: (data: OrderbookSnapshot) => void) {
    this.onOrderbookCallback = cb;
  }

  public onTrade(cb: (trade: Trade) => void) {
    this.onTradeCallback = cb;
  }

  public onUserSnapshot(cb: (snapshot: UserSnapshotEvent) => void) {
    this.onUserSnapshotCallback = cb;
  }

  public onConnectionChange(cb: (connected: boolean) => void) {
    this.onConnectionChangeCallback = cb;
  }

  public onError(cb: (message: string) => void) {
    this.onErrorCallback = cb;
  }

  public getConnectedStatus(): boolean {
    return this.isConnected;
  }

  public disconnect() {
    this.manuallyClosed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.subscribedTopics.clear();
    this.isAuthenticated = false;
    this.setConnected(false);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore teardown close errors
      }
      this.ws = null;
    }
  }

  private setConnected(connected: boolean) {
    if (this.isConnected !== connected) {
      this.isConnected = connected;
      this.onConnectionChangeCallback?.(connected);
    }
  }

  private openSocket() {
    if (this.manuallyClosed) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.manuallyClosed || this.ws !== ws) {
          ws.close();
          return;
        }
        this.reconnectAttempts = 0;
        this.subscribedTopics.clear();
        this.isAuthenticated = false;
        this.setConnected(true);

        if (this.token) {
          this.sendFrame({ method: 'AUTH', token: this.token, id: Date.now() });
        }
        this.syncSubscriptions();
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        this.handleMessage(event.data);
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
        }
        this.subscribedTopics.clear();
        this.isAuthenticated = false;
        this.setConnected(false);
        this.scheduleReconnect();
      };
    } catch {
      this.setConnected(false);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.manuallyClosed || this.reconnectTimer) return;
    const delayMs = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 10_000);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }

  private sendFrame(payload: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private getDesiredTopics(): Set<string> {
    const desired = new Set<string>();
    if (this.activeSymbol) {
      desired.add(`depth.${this.activeSymbol}`);
      desired.add(`trade.${this.activeSymbol}`);
    }
    for (const symbol of this.watchedDepthSymbols) {
      desired.add(`depth.${symbol}`);
    }
    if (this.isAuthenticated) {
      desired.add('balance');
    }
    return desired;
  }

  private syncSubscriptions() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const desired = this.getDesiredTopics();
    const toUnsubscribe: string[] = [];
    const toSubscribe: string[] = [];

    for (const topic of this.subscribedTopics) {
      if (!desired.has(topic)) {
        toUnsubscribe.push(topic);
      }
    }
    for (const topic of desired) {
      if (!this.subscribedTopics.has(topic)) {
        toSubscribe.push(topic);
      }
    }

    if (toUnsubscribe.length > 0) {
      this.sendFrame({
        method: 'UNSUBSCRIBE',
        params: toUnsubscribe,
        id: Date.now(),
      });
      for (const topic of toUnsubscribe) {
        this.subscribedTopics.delete(topic);
      }
    }

    if (toSubscribe.length > 0) {
      this.sendFrame({
        method: 'SUBSCRIBE',
        params: toSubscribe,
        id: Date.now() + 1,
      });
      for (const topic of toSubscribe) {
        this.subscribedTopics.add(topic);
      }
    }
  }

  private handleMessage(rawData: unknown) {
    let message: any;
    try {
      message = JSON.parse(String(rawData));
    } catch {
      return;
    }

    if (!message || typeof message !== 'object') return;

    switch (message.type) {
      case 'connected':
      case 'subscription_ack':
        return;

      case 'authenticated':
        this.isAuthenticated = true;
        this.syncSubscriptions();
        return;

      case 'error':
        if (typeof message.message === 'string') {
          this.onErrorCallback?.(message.message);
        }
        return;

      case 'orderbook_snapshot':
        if (message.data) {
          this.handleLiveOrderbook(message.data);
        }
        return;

      case 'trade':
        if (message.data) {
          this.handleLiveTrade(message.data);
        }
        return;

      case 'user_snapshot':
        if (message.data) {
          this.handleUserSnapshot(message.data);
        }
        return;

      default: {
        const data = message.data ?? message;
        if (data && data.bids && data.asks) {
          this.handleLiveOrderbook(data);
        }
      }
    }
  }

  private handleLiveOrderbook(data: any) {
    const rawBids = data.bids || {};
    const rawAsks = data.asks || {};

    const bidsArr = Object.entries(rawBids)
      .map(([priceStr, bidObj]: [string, any]) => ({
        price: parseFloat(priceStr),
        size: parseFloat(bidObj?.availableQty || bidObj?.qty || '0'),
        total: 0,
        depthPercent: 0,
      }))
      .filter((level) => Number.isFinite(level.price) && level.price > 0 && level.size > 0)
      .sort((a, b) => b.price - a.price)
      .slice(0, 15);

    const asksArr = Object.entries(rawAsks)
      .map(([priceStr, askObj]: [string, any]) => ({
        price: parseFloat(priceStr),
        size: parseFloat(askObj?.availableQty || askObj?.qty || '0'),
        total: 0,
        depthPercent: 0,
      }))
      .filter((level) => Number.isFinite(level.price) && level.price > 0 && level.size > 0)
      .sort((a, b) => a.price - b.price)
      .slice(0, 15);

    let cumBids = 0;
    for (const b of bidsArr) {
      cumBids += b.size;
      b.total = cumBids;
    }

    let cumAsks = 0;
    for (const a of asksArr) {
      cumAsks += a.size;
      a.total = cumAsks;
    }

    const maxCum = Math.max(cumBids, cumAsks, 1);
    for (const b of bidsArr) {
      b.depthPercent = (b.total / maxCum) * 100;
    }
    for (const a of asksArr) {
      a.depthPercent = (a.total / maxCum) * 100;
    }

    const topBid = bidsArr[0]?.price;
    const topAsk = asksArr[0]?.price;
    const spread =
      topBid !== undefined && topAsk !== undefined ? Math.max(0, topAsk - topBid) : 0;

    const rawLastTraded = parseOptionalNumber(data.lastTradedPrice);
    const lastTradedPrice =
      rawLastTraded !== null && rawLastTraded > 0 ? rawLastTraded : null;

    this.onOrderbookCallback?.({
      marketId: data.marketId || this.activeSymbol || '',
      symbol: data.symbol,
      bids: bidsArr,
      asks: asksArr,
      spread,
      spreadPercent: topAsk && topAsk > 0 ? (spread / topAsk) * 100 : 0,
      markPrice: parseOptionalNumber(data.markPrice),
      indexPrice: parseOptionalNumber(data.indexPrice),
      isOracleHealthy:
        typeof data.isOracleHealthy === 'boolean' ? data.isOracleHealthy : undefined,
      fundingRate: parseOptionalNumber(data.fundingRate),
      fundingPeriodHours: parseOptionalNumber(data.fundingPeriodHours),
      nextFundingTime: parseOptionalNumber(data.nextFundingTime),
      maxLeverage: parseOptionalNumber(data.maxLeverage),
      lastTradedPrice,
    });
  }

  private handleLiveTrade(data: any) {
    const price = Number(data.price);
    const size = Number(data.size);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size <= 0) {
      return;
    }
    if (
      this.activeSymbol &&
      typeof data.symbol === 'string' &&
      data.symbol !== this.activeSymbol
    ) {
      return;
    }

    const timestampMs = parseTradeTimestampMs(data.time);

    this.onTradeCallback?.({
      id: typeof data.id === 'string' ? data.id : `trade-${Date.now()}-${Math.random()}`,
      marketId: typeof data.marketId === 'string' ? data.marketId : undefined,
      symbol: typeof data.symbol === 'string' ? data.symbol : undefined,
      price,
      size,
      side: data.side === 'sell' ? 'sell' : 'buy',
      time: formatTradeTime(data.time, timestampMs),
      timestampMs,
    });
  }

  private handleUserSnapshot(data: any) {
    if (!data || typeof data.userId !== 'string') return;
    this.onUserSnapshotCallback?.({
      userId: data.userId,
      availableBalance: String(data.availableBalance ?? '0'),
      lockedBalance: String(data.lockedBalance ?? '0'),
      positions: Array.isArray(data.positions) ? data.positions : [],
    });
  }
}
