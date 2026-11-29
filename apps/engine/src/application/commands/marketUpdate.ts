import type { ToEngine } from 'commons';
import { Money } from '../../utils/money';
import { orderbooks } from '../../domain/orderbook';

type updateMarket = Extract<ToEngine, { messageType: 'market_update' }>;

export async function handleMarketUpdate(message: updateMarket) {
	console.log('Updating market');
	const existing = orderbooks.find(
		(book) => book.marketId === message.marketId,
	);

	if (
		existing &&
		typeof message.markPrice === 'string' &&
		/^\d+(\.\d+)?$/.test(message.markPrice.trim()) &&
		new Money(message.markPrice.trim()).gt(0)
	) {
		existing.markPrice = message.markPrice.trim();
	}

	console.log('Updated market');
}
