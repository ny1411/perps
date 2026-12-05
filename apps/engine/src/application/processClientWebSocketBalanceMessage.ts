import { INSURANCE_FUND_USER_ID, balances } from '../domain/orderbook';
import { getOpenPositionsByUser } from '../domain/positions';
import { publisher } from '../infrastructure/redis/client';

export async function processClientWebSocketBalanceMessage() {
	try {
		const positionsByUser = getOpenPositionsByUser();

		// for...of waits for await to complete
		for (const [userId, balance] of balances) {
			if (userId === INSURANCE_FUND_USER_ID) continue;
			const snapshot = {
				userId: userId,
				availableBalance: balance.available,
				lockedBalance: balance.locked,
				positions: positionsByUser.get(userId) ?? [],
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
