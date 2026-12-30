import { orderbooks } from '../domain/orderbook';
import { DEFAULT_MAX_LEVERAGE } from '../domain/pricing/funding';
import { publisher } from '../infrastructure/redis/client';

export async function processClientWebSocketMarketMessage() {
	try {
		// for...of waits for await to complete
		for (const orderbook of orderbooks) {
			const bids = orderbook.bids;
			const asks = orderbook.asks;

			const snapshot = {
				marketId: orderbook.marketId,
				symbol: orderbook.symbol,
				bids: Object.fromEntries(bids),
				asks: Object.fromEntries(asks),
				markPrice: orderbook.markPrice,
				indexPrice: orderbook.indexPrice,
				isOracleHealthy: orderbook.isOracleHealthy,
				fundingRate: orderbook.fundingRate,
				fundingPeriodHours: orderbook.fundingPeriodHours,
				nextFundingTime: orderbook.nextFundingTimeMs ?? null,
				maxLeverage: orderbook.maxLeverage ?? DEFAULT_MAX_LEVERAGE,
				lastTradedPrice: orderbook.lastTradedPrice,
				timestamp: Date.now(),
			};

			await publisher.xAdd('client-ws', '*', {
				type: 'orderbook_snapshot',
				data: JSON.stringify(snapshot),
			});
		}
	} catch (e) {
		console.error('Unable to send orderbook data to client-side web socket');
	}
}
