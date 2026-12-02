import { OrderbookSnapshot, Trade } from '../types/exchange';

export class MarketDataClient {
  private ws: WebSocket | null = null;
  private url: string;
  private onOrderbookCallback: ((data: OrderbookSnapshot) => void) | null = null;
  private onTradeCallback: ((trade: Trade) => void) | null = null;
  private isConnected = false;
  private fallbackInterval: any = null;
  private currentMarket: string = 'SOL-PERP';
  private subscribedMarket: string | null = null;
  private currentPrice: number = 182.45;

  constructor(url: string = 'ws://localhost:8080') {
    this.url = url;
  }

  public connect(marketSymbol: string = 'SOL-PERP', basePrice: number = 182.45) {
    this.currentMarket = marketSymbol;
    this.currentPrice = basePrice;

    try {
      this.ws = new WebSocket(this.url);

      this.ws.onopen = () => {
        this.isConnected = true;
        this.stopFallback();
        this.subscribeMarket(marketSymbol);
      };

      this.ws.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          const data = message.data ?? message;
          if (message.type === 'orderbook_snapshot' || data.bids) {
            this.handleLiveOrderbook(data);
          }
        } catch (e) {
          // Non-JSON welcome message or raw text
        }
      };

      this.ws.onerror = () => {
        this.startFallback();
      };

      this.ws.onclose = () => {
        this.isConnected = false;
        this.startFallback();
      };
    } catch (e) {
      this.startFallback();
    }
  }

  public setMarket(marketSymbol: string, basePrice: number) {
    this.currentMarket = marketSymbol;
    this.currentPrice = basePrice;
    if (this.isConnected && this.ws?.readyState === WebSocket.OPEN) {
      if (this.subscribedMarket && this.subscribedMarket !== marketSymbol) {
        this.sendMarketSubscription('UNSUBSCRIBE', this.subscribedMarket);
      }
      this.subscribeMarket(marketSymbol);
    }
    if (!this.isConnected) this.emitSimulatedData();
  }

  public onOrderbook(cb: (data: OrderbookSnapshot) => void) {
    this.onOrderbookCallback = cb;
  }

  public onTrade(cb: (trade: Trade) => void) {
    this.onTradeCallback = cb;
  }

  public getConnectedStatus(): boolean {
    return this.isConnected;
  }

  private subscribeMarket(marketSymbol: string) {
    if (this.subscribedMarket === marketSymbol) return;
    this.sendMarketSubscription('SUBSCRIBE', marketSymbol);
    this.subscribedMarket = marketSymbol;
  }

  private sendMarketSubscription(method: 'SUBSCRIBE' | 'UNSUBSCRIBE', marketSymbol: string) {
    this.ws?.send(JSON.stringify({
      method,
      params: [`depth.${marketSymbol}`, `trade.${marketSymbol}`],
      id: Date.now(),
    }));
  }

  private handleLiveOrderbook(data: any) {
    // Transform backend orderbook bids/asks maps
    const rawBids = data.bids || {};
    const rawAsks = data.asks || {};

    const bidsArr = Object.entries(rawBids).map(([priceStr, bidObj]: [string, any]) => ({
      price: parseFloat(priceStr),
      size: parseFloat(bidObj.availableQty || bidObj.qty || '1'),
      total: 0,
      depthPercent: 0,
    })).sort((a, b) => b.price - a.price).slice(0, 15);

    const asksArr = Object.entries(rawAsks).map(([priceStr, askObj]: [string, any]) => ({
      price: parseFloat(priceStr),
      size: parseFloat(askObj.availableQty || askObj.qty || '1'),
      total: 0,
      depthPercent: 0,
    })).sort((a, b) => a.price - b.price).slice(0, 15);

    let cumBids = 0;
    bidsArr.forEach((b) => {
      cumBids += b.size;
      b.total = cumBids;
    });

    let cumAsks = 0;
    asksArr.forEach((a) => {
      cumAsks += a.size;
      a.total = cumAsks;
    });

    const maxCum = Math.max(cumBids, cumAsks, 1);
    bidsArr.forEach((b) => (b.depthPercent = (b.total / maxCum) * 100));
    asksArr.forEach((a) => (a.depthPercent = (a.total / maxCum) * 100));

    const topBid = bidsArr[0]?.price;
    const topAsk = asksArr[0]?.price;
    const spread = topBid !== undefined && topAsk !== undefined
      ? Math.max(0, topAsk - topBid)
      : 0;

    if (this.onOrderbookCallback) {
      const parseOptionalNumber = (value: unknown): number | null => {
        if (value == null || value === '') return null;
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
      };

      this.onOrderbookCallback({
        marketId: data.marketId || this.currentMarket,
        bids: bidsArr,
        asks: asksArr,
        spread: spread,
        spreadPercent: topAsk ? (spread / topAsk) * 100 : 0,
        markPrice: parseOptionalNumber(data.markPrice),
        indexPrice: parseOptionalNumber(data.indexPrice),
        fundingRate: parseOptionalNumber(data.fundingRate),
        nextFundingTime: parseOptionalNumber(data.nextFundingTime),
        maxLeverage: parseOptionalNumber(data.maxLeverage),
        lastTradedPrice: Number(data.lastTradedPrice) || 0,
      });
    }
  }

  private startFallback() {
    if (this.fallbackInterval) return;
    this.emitSimulatedData();
    this.fallbackInterval = setInterval(() => {
      this.emitSimulatedData();
    }, 1200);
  }

  private stopFallback() {
    if (this.fallbackInterval) {
      clearInterval(this.fallbackInterval);
      this.fallbackInterval = null;
    }
  }

  private emitSimulatedData() {
    // Generate realistic fluctuating depth around current price
    const jitter = (Math.random() - 0.495) * (this.currentPrice * 0.001);
    this.currentPrice = +(this.currentPrice + jitter).toFixed(2);

    const step = this.currentPrice > 1000 ? 1 : this.currentPrice > 50 ? 0.05 : 0.001;
    const bids = [];
    const asks = [];

    let cumBid = 0;
    for (let i = 0; i < 14; i++) {
      const p = +(this.currentPrice - (i + 1) * step).toFixed(2);
      const size = +(Math.random() * 8 + 0.5).toFixed(2);
      cumBid += size;
      bids.push({ price: p, size, total: +cumBid.toFixed(2), depthPercent: 0 });
    }

    let cumAsk = 0;
    for (let i = 0; i < 14; i++) {
      const p = +(this.currentPrice + (i + 1) * step).toFixed(2);
      const size = +(Math.random() * 8 + 0.5).toFixed(2);
      cumAsk += size;
      asks.push({ price: p, size, total: +cumAsk.toFixed(2), depthPercent: 0 });
    }

    const maxTotal = Math.max(cumBid, cumAsk);
    bids.forEach((b) => (b.depthPercent = (b.total / maxTotal) * 100));
    asks.forEach((a) => (a.depthPercent = (a.total / maxTotal) * 100));

    const spread = +(asks[0].price - bids[0].price).toFixed(2);
    const spreadPercent = +((spread / asks[0].price) * 100).toFixed(3);

    if (this.onOrderbookCallback) {
      this.onOrderbookCallback({
        marketId: this.currentMarket,
        bids,
        asks,
        spread,
        spreadPercent,
        markPrice: this.currentPrice,
        lastTradedPrice: this.currentPrice,
      });
    }

    if (this.onTradeCallback && Math.random() > 0.4) {
      const isBuy = Math.random() > 0.5;
      const tradePrice = isBuy ? asks[0].price : bids[0].price;
      const tradeSize = +(Math.random() * 5 + 0.1).toFixed(2);
      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now
        .getMinutes()
        .toString()
        .padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

      this.onTradeCallback({
        id: 't-' + Math.random().toString(36).substring(2, 9),
        price: tradePrice,
        size: tradeSize,
        side: isBuy ? 'buy' : 'sell',
        time: timeStr,
      });
    }
  }

  public disconnect() {
    this.stopFallback();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
