import { balances } from '../domain/orderbook';
import { publisher } from '../infrastructure/redis/client';

export async function processClientWebSocketBalanceMessage() {
	try {
		// for...of waits for await to complete
		for (const [userId, balance] of balances) {
			const snapshot = {
				userId: userId,
				availableBalance: balance.available,
				lockedBalance: balance.locked,
			};

			await publisher.xAdd('client-ws', '*', {
				type: 'user_snapshot',
				data: JSON.stringify(snapshot),
			});
		}
	} catch (e) {
		console.error('Unable to send user balance data to client-side web socket');
	}
}
