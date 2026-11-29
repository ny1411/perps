import type { ToEngine } from 'commons';
import { getUserOpenPositions } from '../../domain/positions';
import { publisher } from '../../infrastructure/redis/client';

type GetPositionsMessage = Extract<
	ToEngine,
	{ messageType: 'get_positions' }
> & {
	loopbackId: string;
};

// send to backend with the user's open positions from engine memory
export async function handleGetPositions(
	message: GetPositionsMessage,
	options?: { isReplay?: boolean },
) {
	if (options?.isReplay) return;

	const userPositions = getUserOpenPositions(message.userId, message.marketId);

	await publisher.xAdd('to-backend', '*', {
		loopbackId: message.loopbackId,
		status: 'accepted',
		positions: JSON.stringify(userPositions),
	});
}
