import { isSupportedExchange, type MarketFeedConfig } from 'commons';
import { prisma } from 'db';
import { createClient } from 'redis';
import {
	createMarketManager,
	FEED_RETRY_INTERVAL_MS,
	type MarketWithFeeds,
} from './src/marketRunner';

console.log('Web Socket started');

const redisOptions = process.env.REDIS_URL
	? { url: process.env.REDIS_URL }
	: undefined;

const publisher = await createClient(redisOptions)
	.on('error', (error) => console.error('Market data Redis error:', error))
	.connect();

const manager = createMarketManager(publisher);

async function syncMarkets() {
	const markets = await prisma.market.findMany({
		select: {
			id: true,
			slug: true,
			symbol: true,
			feeds: {
				select: {
					exchange: true,
					weight: true,
					httpsURL: true,
					wssURL: true,
				},
			},
		},
	});

	const normalized: MarketWithFeeds[] = markets.map((market) => ({
		id: market.id,
		slug: market.slug,
		symbol: market.symbol,
		feeds: market.feeds
			.filter((f): f is typeof f & { exchange: MarketFeedConfig['exchange'] } =>
				isSupportedExchange(f.exchange),
			)
			.map((f) => ({
				exchange: f.exchange,
				weight: f.weight,
				httpsURL: f.httpsURL,
				wssURL: f.wssURL,
			})),
	}));

	manager.syncMarketsList(normalized);
}

await syncMarkets();
setInterval(() => void syncMarkets().catch(console.error), FEED_RETRY_INTERVAL_MS);
