import type { ToEngine } from 'commons';
import { orderbooks } from '../../domain/orderbook';
import { DEFAULT_FUNDING_PERIOD_HOURS } from '../../domain/pricing/markPrice';
import { publisher } from '../../infrastructure/redis/client';

type CreateMarketMessage = Extract<
	ToEngine,
	{ messageType: 'create_market' }
> & { loopbackId: string };

export async function handleCreateMarket(
	message: CreateMarketMessage,
	options?: { isReplay?: boolean },
) {
	console.log('Creating new market');
	const existing = orderbooks.find(
		(book) => book.marketId === message.marketId,
	);
	const feeds = Array.isArray(message.feeds) ? message.feeds : [];

	if (!existing) {
		orderbooks.push({
			bids: new Map(),
			asks: new Map(),
			lastTradedPrice: -1,
			markPrice: null,
			indexPrice: null,
			isOracleHealthy: false,
			lastIndexUpdatedAt: null,
			lastLiveReceiptMs: null,
			fundingRate: '0',
			fundingPeriodHours: DEFAULT_FUNDING_PERIOD_HOURS,
			biasSamples: [],
			feeds,
			marketId: message.marketId,
			symbol: message.symbol,
		});
	} else if (feeds.length > 0) {
		existing.feeds = feeds;
	}
	console.log('Created new market');

	if (options?.isReplay) return;

	await publisher.xAdd('to-backend', '*', {
		status: 'accepted',
		loopbackId: message.loopbackId,
	});
}
