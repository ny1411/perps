import {
	extractSpotSymbolFromFeed,
	serializeEngineMessage,
	type MarketFeedConfig,
} from 'commons';
import { EXCHANGE_SPOT_ADAPTERS } from './adapters';
import { calculatePriceIndex, type FeedObservation } from './priceIndex';

export const FEED_RETRY_INTERVAL_MS = 10_000;
export const FEED_HTTP_REFRESH_AFTER_MS = 30_000;
export const PRICE_INDEX_TICK_MS = 1_000;

export type MarketWithFeeds = {
	id: string;
	slug: string;
	symbol: string;
	feeds: MarketFeedConfig[];
};

export type StreamPublisher = {
	xAdd: (
		key: string,
		id: string,
		message: Record<string, string>,
	) => Promise<unknown>;
};

type FeedHandle = FeedObservation & {
	config: MarketFeedConfig;
	symbol: string;
	ws: WebSocket | null;
	reconnectTimer: ReturnType<typeof setTimeout> | null;
	stopped: boolean;
};

type RunningMarket = {
	configSignature: string;
	feeds: FeedHandle[];
	tickTimer: ReturnType<typeof setInterval>;
	healthTimer: ReturnType<typeof setInterval>;
};

function getFeedSignature(market: MarketWithFeeds): string {
	return JSON.stringify(
		[...market.feeds]
			.sort((a, b) => a.exchange.localeCompare(b.exchange))
			.map((f) => [f.exchange, f.weight, f.httpsURL, f.wssURL]),
	);
}

export function createMarketManager(publisher: StreamPublisher) {
	const runningMarkets = new Map<string, RunningMarket>();

	async function fetchLatestHttpTrade(handle: FeedHandle): Promise<boolean> {
		const adapter = EXCHANGE_SPOT_ADAPTERS[handle.exchange];
		try {
			const response = await fetch(handle.config.httpsURL);
			if (!response.ok) {
				throw new Error(`HTTP ${response.status}`);
			}
			const data = await response.json();
			const price = adapter.parseHttpLastTradePrice(data);
			if (!price) {
				throw new Error('No valid spot trade price in HTTP payload');
			}
			handle.lastTradePrice = price;
			handle.lastUpdatedAt = Date.now();
			return true;
		} catch (error) {
			console.error(
				`Spot HTTP fetch failed for ${handle.exchange} (${handle.symbol}):`,
				error,
			);
			return false;
		}
	}

	function scheduleFeedRetry(handle: FeedHandle, marketSlug: string) {
		if (handle.stopped || handle.reconnectTimer) return;
		handle.reconnectTimer = setTimeout(() => {
			handle.reconnectTimer = null;
			if (!handle.stopped) {
				connectFeed(handle, marketSlug);
			}
		}, FEED_RETRY_INTERVAL_MS);
	}

	function connectFeed(handle: FeedHandle, marketSlug: string) {
		if (handle.stopped) return;
		if (
			handle.ws &&
			(handle.ws.readyState === WebSocket.OPEN ||
				handle.ws.readyState === WebSocket.CONNECTING)
		) {
			return;
		}

		const adapter = EXCHANGE_SPOT_ADAPTERS[handle.exchange];
		const ws = new WebSocket(handle.config.wssURL);
		handle.ws = ws;

		ws.onopen = () => {
			if (handle.stopped || handle.ws !== ws) {
				ws.close();
				return;
			}
			handle.wsConnected = true;
			for (const frame of adapter.buildSubscribeFrames(
				handle.config,
				handle.symbol,
			)) {
				ws.send(frame);
			}
			void fetchLatestHttpTrade(handle).then((ok) => {
				if (!ok && !handle.lastTradePrice && !handle.stopped && handle.ws === ws) {
					ws.close();
				}
			});
		};

		ws.onmessage = (event) => {
			if (handle.stopped || handle.ws !== ws) return;
			try {
				const price = adapter.parseWsTradePrice(
					String(event.data),
					handle.symbol,
				);
				if (price) {
					handle.lastTradePrice = price;
					handle.lastUpdatedAt = Date.now();
				}
			} catch (error) {
				console.error(
					`Invalid WS message from ${handle.exchange} for ${marketSlug}:`,
					error,
				);
			}
		};

		ws.onclose = () => {
			if (handle.ws === ws) {
				handle.ws = null;
			}
			handle.wsConnected = false;
			scheduleFeedRetry(handle, marketSlug);
		};

		ws.onerror = () => {
			handle.wsConnected = false;
			try {
				ws.close();
			} catch {
				// ignore close errors during teardown
			}
		};
	}

	function stopMarket(marketId: string) {
		const existing = runningMarkets.get(marketId);
		if (!existing) return;

		clearInterval(existing.tickTimer);
		clearInterval(existing.healthTimer);

		for (const handle of existing.feeds) {
			handle.stopped = true;
			if (handle.reconnectTimer) {
				clearTimeout(handle.reconnectTimer);
				handle.reconnectTimer = null;
			}
			if (handle.ws) {
				try {
					handle.ws.close();
				} catch {
					// ignore close error
				}
				handle.ws = null;
			}
		}

		runningMarkets.delete(marketId);
	}

	function startMarket(market: MarketWithFeeds) {
		const configSignature = getFeedSignature(market);
		const existing = runningMarkets.get(market.id);
		if (existing) {
			if (existing.configSignature === configSignature) return;
			stopMarket(market.id);
		}

		const feeds: FeedHandle[] = [];
		for (const feed of market.feeds) {
			const symbol = extractSpotSymbolFromFeed(feed);
			if (!symbol) {
				console.error(
					`Skipping invalid feed symbol on ${market.slug} (${feed.exchange})`,
				);
				continue;
			}
			const handle: FeedHandle = {
				exchange: feed.exchange,
				weight: feed.weight,
				lastTradePrice: null,
				lastUpdatedAt: null,
				wsConnected: false,
				config: feed,
				symbol,
				ws: null,
				reconnectTimer: null,
				stopped: false,
			};
			feeds.push(handle);
			connectFeed(handle, market.slug);
		}

		let publishing = false;
		const tickTimer = setInterval(() => {
			if (publishing) return;
			publishing = true;

			const now = Date.now();
			const result = calculatePriceIndex(feeds, now);
			const payload = serializeEngineMessage({
				loopbackId: '',
				messageType: 'market_update',
				marketId: market.id,
				indexPrice: result.indexPrice ?? '',
				updatedAt: new Date(now).toISOString(),
				isOracleHealthy: result.ok,
				activeFeedCount: result.activeFeeds.length,
			});

			void publisher
				.xAdd('engine', '*', payload)
				.catch((error) =>
					console.error(
						`Failed to publish Price Index for ${market.slug}:`,
						error,
					),
				)
				.finally(() => {
					publishing = false;
				});
		}, PRICE_INDEX_TICK_MS);

		// Keep quiet connected feeds fresh via HTTP and ensure disconnected feeds retry every 10s.
		const healthTimer = setInterval(() => {
			const now = Date.now();
			for (const handle of feeds) {
				if (handle.stopped) continue;
				if (!handle.wsConnected) {
					connectFeed(handle, market.slug);
					continue;
				}
				if (
					handle.lastUpdatedAt === null ||
					now - handle.lastUpdatedAt >= FEED_HTTP_REFRESH_AFTER_MS
				) {
					void fetchLatestHttpTrade(handle);
				}
			}
		}, FEED_RETRY_INTERVAL_MS);

		runningMarkets.set(market.id, {
			configSignature,
			feeds,
			tickTimer,
			healthTimer,
		});
	}

	function syncMarketsList(markets: MarketWithFeeds[]) {
		const activeIds = new Set(markets.map((m) => m.id));
		for (const runningId of runningMarkets.keys()) {
			if (!activeIds.has(runningId)) {
				stopMarket(runningId);
			}
		}
		for (const market of markets) {
			startMarket(market);
		}
	}

	function stopAll() {
		for (const marketId of [...runningMarkets.keys()]) {
			stopMarket(marketId);
		}
	}

	return {
		startMarket,
		stopMarket,
		syncMarketsList,
		stopAll,
	};
}
