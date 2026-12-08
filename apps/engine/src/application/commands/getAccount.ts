import type { ToEngine } from 'commons';
import { balances } from '../../domain/orderbook';
import { getUserOpenPositions } from '../../domain/positions';
import { publisher } from '../../infrastructure/redis/client';

export async function handleGetAccount(
	message: Extract<ToEngine, { messageType: 'get_account' }> & { loopbackId: string },
	options?: { isReplay?: boolean },
) {
	if (options?.isReplay) return;
	const balance = balances.get(message.userId);
	await publisher.xAdd('to-backend', '*', {
		loopbackId: message.loopbackId,
		status: 'accepted',
		account: JSON.stringify({
			userId: message.userId,
			availableBalance: balance?.available ?? '0',
			lockedBalance: balance?.locked ?? '0',
			positions: getUserOpenPositions(message.userId),
		}),
	});
}
