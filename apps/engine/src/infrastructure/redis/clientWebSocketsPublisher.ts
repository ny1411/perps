import { withEngineLock } from '../recovery/lock';
import type { MatchFill } from '../../domain/order.types';
import { processClientWebSocketBalanceMessage } from '../../application/processClientWebSocketBalanceMessage';
import { processClientWebSocketMarketMessage } from '../../application/processClientWebSocketMarketMessage';
import { publisher } from './client';

export async function publishTradeFills(fills: MatchFill[]) {
	for (const fill of fills) {
		await publisher.xAdd('client-ws', '*', {
			type: 'trade',
			data: JSON.stringify({
				id: fill.id,
				marketId: fill.marketId,
				symbol: fill.symbol,
				price: Number(fill.price),
				size: Number(fill.qty),
				side: fill.takerSide,
				time: new Date(fill.timestamp).toISOString(),
			}),
		});
	}
}

export async function sendMarketDataToClientWebSocket() {
	setInterval(async () => {
		try {
			await withEngineLock(() => processClientWebSocketMarketMessage());
		} catch (e) {
			console.error('Failed to process client-side web socket message');
		}
	}, 1000);
}

export async function sendBalanceDataToClientWebSocket() {
	setInterval(async () => {
		try {
			await withEngineLock(() => processClientWebSocketBalanceMessage());
		} catch (e) {
			console.error('Failed to process client-side web socket message');
		}
	}, 1000);
}
