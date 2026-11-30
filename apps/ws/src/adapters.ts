import type { ExchangeId, MarketFeedConfig } from 'commons';
import { isPositiveDecimalString } from './priceIndex';

export type ExchangeSpotAdapter = {
	buildSubscribeFrames: (feed: MarketFeedConfig, symbol: string) => string[];
	parseWsTradePrice: (rawData: string, expectedSymbol: string) => string | null;
	parseHttpLastTradePrice: (data: unknown) => string | null;
};

function normalizePositivePrice(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	return isPositiveDecimalString(trimmed) ? trimmed : null;
}

const binanceAdapter: ExchangeSpotAdapter = {
	buildSubscribeFrames(feed, symbol) {
		const url = new URL(feed.wssURL);
		const hasStreamInUrl =
			url.searchParams.has('streams') ||
			/^\/ws\/[A-Za-z0-9]+@(trade|aggTrade)$/.test(url.pathname);
		if (hasStreamInUrl) return [];
		return [
			JSON.stringify({
				method: 'SUBSCRIBE',
				params: [`${symbol.toLowerCase()}@trade`],
				id: 1,
			}),
		];
	},

	parseWsTradePrice(rawData, expectedSymbol) {
		const parsed = JSON.parse(rawData) as Record<string, unknown>;
		const msg =
			parsed && typeof parsed.data === 'object' && parsed.data !== null
				? (parsed.data as Record<string, unknown>)
				: parsed;

		if (!msg || (msg.e !== 'trade' && msg.e !== 'aggTrade')) return null;
		if (
			typeof msg.s === 'string' &&
			msg.s.toUpperCase() !== expectedSymbol.toUpperCase()
		) {
			return null;
		}
		return normalizePositivePrice(msg.p);
	},

	parseHttpLastTradePrice(data) {
		// Binance /api/v3/trades returns oldest-first, so latest trade is at the tail.
		if (Array.isArray(data) && data.length > 0) {
			const latest = data[data.length - 1] as Record<string, unknown> | undefined;
			return normalizePositivePrice(latest?.price);
		}
		if (data && typeof data === 'object') {
			return normalizePositivePrice((data as Record<string, unknown>).price);
		}
		return null;
	},
};

const backpackAdapter: ExchangeSpotAdapter = {
	buildSubscribeFrames(_feed, symbol) {
		return [
			JSON.stringify({
				method: 'SUBSCRIBE',
				params: [`trade.${symbol}`, `ticker.${symbol}`],
				id: 1,
			}),
		];
	},

	parseWsTradePrice(rawData, expectedSymbol) {
		const parsed = JSON.parse(rawData) as Record<string, unknown>;
		const msg =
			parsed && typeof parsed.data === 'object' && parsed.data !== null
				? (parsed.data as Record<string, unknown>)
				: parsed;

		if (!msg) return null;
		if (
			typeof msg.s === 'string' &&
			msg.s.toUpperCase() !== expectedSymbol.toUpperCase()
		) {
			return null;
		}

		if (msg.e === 'trade') {
			return normalizePositivePrice(msg.p);
		}
		if (msg.e === 'ticker') {
			// Ticker 'c' reflects the latest spot trade close price on a 1s cadence.
			return normalizePositivePrice(msg.c);
		}
		return null;
	},

	parseHttpLastTradePrice(data) {
		// Backpack /api/v1/trades returns newest-first, so latest trade is at index 0.
		if (Array.isArray(data) && data.length > 0) {
			const latest = data[0] as Record<string, unknown> | undefined;
			return normalizePositivePrice(latest?.price);
		}
		if (data && typeof data === 'object') {
			return normalizePositivePrice(
				(data as Record<string, unknown>).lastPrice,
			);
		}
		return null;
	},
};

export const EXCHANGE_SPOT_ADAPTERS: Record<ExchangeId, ExchangeSpotAdapter> = {
	binance: binanceAdapter,
	backpack: backpackAdapter,
};
