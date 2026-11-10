import type { ToEngine } from 'commons';
import { orderbooks } from '../../domain/orderbook';

type updateMarket = Extract<ToEngine, { messageType: 'market_update' }>;

export async function handleMarketUpdate(message: updateMarket) {
	console.log('Updating market');
	const existing = orderbooks.find(
		(book) => book.marketId === message.marketId,
	);

	if (existing) {
		existing.markPrice = message.markPrice;
	}

	console.log('Updated market');
}
