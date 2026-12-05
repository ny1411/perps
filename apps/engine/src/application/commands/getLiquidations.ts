import type { ToEngine } from 'commons';
import { getLiquidationHistory } from '../../domain/risk/insuranceFund';
import { publisher } from '../../infrastructure/redis/client';

type GetLiquidationsMessage = Extract<
	ToEngine,
	{ messageType: 'get_liquidations' }
> & {
	loopbackId: string;
};

export async function handleGetLiquidations(
	message: GetLiquidationsMessage,
	options?: { isReplay?: boolean },
) {
	if (options?.isReplay) return;

	const liquidations = getLiquidationHistory({
		marketId: message.marketId,
		userId: message.userId,
		limit: message.limit,
	});

	await publisher.xAdd('to-backend', '*', {
		loopbackId: message.loopbackId,
		status: 'accepted',
		liquidations: JSON.stringify(liquidations),
	});
}
