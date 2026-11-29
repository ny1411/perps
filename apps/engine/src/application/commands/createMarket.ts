import type { ToEngine } from 'commons';
import { orderbooks } from '../../domain/orderbook';
import { publisher } from '../../infrastructure/redis/client';

type createOrderMessage = Extract<
	ToEngine,
	{ messageType: 'create_market' }
> & { loopbackId: string };

export async function handleCreateMarket(
	message: createOrderMessage,
	options?: { isReplay?: boolean },
) {
	console.log('Creating new market');
	const existing = orderbooks.find(
		(book) => book.marketId === message.marketId,
	);

	if (!existing) {
		orderbooks.push({
			bids: new Map(),
			asks: new Map(),
			lastTradedPrice: -1,
			markPrice: null,
			marketId: message.marketId,
			symbol: message.symbol,
		});
	}
	console.log('Created new market');

	if (options?.isReplay) return;

	await publisher.xAdd('to-backend', '*', {
		status: 'accepted',
		loopbackId: message.loopbackId,
	});
}
