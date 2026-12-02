import type { ToEngine } from 'commons';
import { getFeeVaultSnapshot, getUserFeeProfile } from '../../domain/fees';
import { publisher } from '../../infrastructure/redis/client';

type GetUserFeesMessage = Extract<
	ToEngine,
	{ messageType: 'get_user_fees' }
> & {
	loopbackId: string;
};

export async function handleGetUserFees(
	message: GetUserFeesMessage,
	options?: { isReplay?: boolean },
) {
	if (options?.isReplay) return;

	const feeProfile = getUserFeeProfile(message.userId);
	const feeVault = getFeeVaultSnapshot();

	await publisher.xAdd('to-backend', '*', {
		loopbackId: message.loopbackId,
		status: 'accepted',
		feeProfile: JSON.stringify(feeProfile),
		feeVault: JSON.stringify(feeVault),
	});
}
