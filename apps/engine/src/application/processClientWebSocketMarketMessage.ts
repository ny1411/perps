import { orderbooks } from '../domain/orderbook';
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
				lastTradedPrice: orderbook.lastTradedPrice,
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
