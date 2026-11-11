import { orderbooks } from '../domain/orderbook';
import { publisher } from '../infrastructure/redis/client';

export async function processClientWebSocketMessage() {
	try {
		// for...of waits for await to complete
		for (const orderbook of orderbooks) {
			const snapshot = {
				marketId: orderbook.marketId,
				bids: [...orderbook.bids.entries()],
				asks: [...orderbook.asks.entries()],
				markPrice: orderbook.markPrice,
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
