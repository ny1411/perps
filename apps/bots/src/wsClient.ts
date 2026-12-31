import type { AccountSnapshot } from 'commons';

export interface BookLevel {
	price: number;
	size: number;
}

export interface MarketSnapshot {
	marketId: string;
	symbol: string;
	bids: BookLevel[];
	asks: BookLevel[];
	markPrice: number | null;
	indexPrice: number | null;
	isOracleHealthy: boolean;
	lastTradedPrice: number | null;
	receivedAtMs: number;
}

export interface TradeEvent {
	id: string;
	marketId: string;
	symbol: string;
	price: number;
	size: number;
	side: 'buy' | 'sell';
}

export interface BotWsClientOptions {
	url: string;
	getToken?: () => string | null;
	subscribeMarketFeeds?: boolean;
	onOrderbookSnapshot?: (snapshot: MarketSnapshot) => void;
	onTrade?: (trade: TradeEvent) => void;
	onUserSnapshot?: (snapshot: AccountSnapshot) => void;
}

function parseBookLevels(
	raw: Record<string, { availableQty?: string; qty?: string }> | undefined,
	side: 'buy' | 'sell',
): BookLevel[] {
	if (!raw || typeof raw !== 'object') return [];
	const levels: BookLevel[] = [];
	for (const [priceStr, entry] of Object.entries(raw)) {
		const price = Number(priceStr);
		const size = Number(entry?.availableQty ?? entry?.qty ?? '0');
		if (Number.isFinite(price) && price > 0 && Number.isFinite(size) && size > 0) {
			levels.push({ price, size });
		}
	}
	levels.sort((a, b) => (side === 'buy' ? b.price - a.price : a.price - b.price));
	return levels;
}

function parseOptionalPositive(raw: unknown): number | null {
	if (raw === null || raw === undefined || raw === '') return null;
	const num = Number(raw);
	return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * WebSocket client connecting to `client-ws` using standard AUTH and SUBSCRIBE frames.
 */
export class BotWsClient {
	private readonly url: string;
	private readonly getToken?: () => string | null;
	private readonly subscribeMarketFeeds: boolean;
	private readonly onOrderbookSnapshot?: (snapshot: MarketSnapshot) => void;
	private readonly onTrade?: (trade: TradeEvent) => void;
	private readonly onUserSnapshot?: (snapshot: AccountSnapshot) => void;

	private ws: WebSocket | null = null;
	private watchedSymbols = new Set<string>();
	private subscribedTopics = new Set<string>();
	private isAuthenticated = false;
	private closed = false;
	private reconnectAttempts = 0;
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private lastAuthTokenSent: string | null = null;

	constructor(options: BotWsClientOptions) {
		this.url = options.url;
		this.getToken = options.getToken;
		this.subscribeMarketFeeds = options.subscribeMarketFeeds ?? true;
		this.onOrderbookSnapshot = options.onOrderbookSnapshot;
		this.onTrade = options.onTrade;
		this.onUserSnapshot = options.onUserSnapshot;
	}

	public start(): void {
		this.closed = false;
		this.connect();
	}

	public stop(): void {
		this.closed = true;
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		this.subscribedTopics.clear();
		this.isAuthenticated = false;
		if (this.ws) {
			try {
				this.ws.close();
			} catch {
				// ignore socket close errors on shutdown
			}
			this.ws = null;
		}
	}

	public setWatchedSymbols(symbols: string[]): void {
		this.watchedSymbols = new Set(symbols.filter(Boolean));
		this.syncSubscriptions();
	}

	public refreshAuth(): void {
		const token = this.getToken?.() ?? null;
		if (!token || token === this.lastAuthTokenSent) return;
		if (this.ws && this.ws.readyState === WebSocket.OPEN) {
			this.lastAuthTokenSent = token;
			this.sendFrame({ method: 'AUTH', token, id: Date.now() });
		}
	}

	private connect(): void {
		if (this.closed) return;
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
				if (this.closed || this.ws !== ws) {
					ws.close();
					return;
				}
				this.reconnectAttempts = 0;
				this.subscribedTopics.clear();
				this.isAuthenticated = false;
				this.lastAuthTokenSent = null;

				const token = this.getToken?.() ?? null;
				if (token) {
					this.lastAuthTokenSent = token;
					this.sendFrame({ method: 'AUTH', token, id: Date.now() });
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
				this.scheduleReconnect();
			};
		} catch {
			this.scheduleReconnect();
		}
	}

	private scheduleReconnect(): void {
		if (this.closed || this.reconnectTimer) return;
		const delayMs = Math.min(1_000 * Math.pow(2, this.reconnectAttempts), 10_000);
		this.reconnectAttempts += 1;
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			this.connect();
		}, delayMs);
	}

	private sendFrame(payload: unknown): void {
		if (this.ws && this.ws.readyState === WebSocket.OPEN) {
			this.ws.send(JSON.stringify(payload));
		}
	}

	private getDesiredTopics(): Set<string> {
		const desired = new Set<string>();
		if (this.subscribeMarketFeeds) {
			for (const symbol of this.watchedSymbols) {
				desired.add(`depth.${symbol}`);
				desired.add(`trade.${symbol}`);
			}
		}
		if (this.isAuthenticated) {
			desired.add('balance');
		}
		return desired;
	}

	private syncSubscriptions(): void {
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

	private handleMessage(rawData: unknown): void {
		let parsed: Record<string, unknown>;
		try {
			parsed = JSON.parse(String(rawData)) as Record<string, unknown>;
		} catch {
			return;
		}
		if (!parsed || typeof parsed !== 'object') return;

		if (parsed.type === 'authenticated') {
			this.isAuthenticated = true;
			this.syncSubscriptions();
			return;
		}

		if (parsed.type === 'orderbook_snapshot' && parsed.data) {
			const data = parsed.data as Record<string, unknown>;
			const marketId =
				typeof data.marketId === 'string' ? data.marketId : '';
			const symbol = typeof data.symbol === 'string' ? data.symbol : '';
			if (!marketId || !symbol) return;

			this.onOrderbookSnapshot?.({
				marketId,
				symbol,
				bids: parseBookLevels(
					data.bids as Record<string, { availableQty?: string; qty?: string }>,
					'buy',
				),
				asks: parseBookLevels(
					data.asks as Record<string, { availableQty?: string; qty?: string }>,
					'sell',
				),
				markPrice: parseOptionalPositive(data.markPrice),
				indexPrice: parseOptionalPositive(data.indexPrice),
				isOracleHealthy:
					typeof data.isOracleHealthy === 'boolean'
						? data.isOracleHealthy
						: true,
				lastTradedPrice: parseOptionalPositive(data.lastTradedPrice),
				receivedAtMs: Date.now(),
			});
			return;
		}

		if (parsed.type === 'trade' && parsed.data) {
			const data = parsed.data as Record<string, unknown>;
			const price = Number(data.price);
			const size = Number(data.size);
			if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size <= 0) {
				return;
			}
			this.onTrade?.({
				id: typeof data.id === 'string' ? data.id : '',
				marketId: typeof data.marketId === 'string' ? data.marketId : '',
				symbol: typeof data.symbol === 'string' ? data.symbol : '',
				price,
				size,
				side: data.side === 'sell' ? 'sell' : 'buy',
			});
			return;
		}

		if (parsed.type === 'user_snapshot' && parsed.data) {
			const data = parsed.data as AccountSnapshot;
			if (typeof data.userId === 'string') {
				this.onUserSnapshot?.(data);
			}
		}
	}
}
