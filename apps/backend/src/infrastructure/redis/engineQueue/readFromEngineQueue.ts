import { prisma } from 'db';
import type {
	EnginePosition,
	EngineReply,
	FeeVaultSnapshot,
	Result,
	UserFeeProfile,
} from 'commons';
import { BACKEND_CONSUMER_GROUP_ID, subscriber } from './redisClient';
import { deletePendingReply, getPendingReply } from '../pendingReply';

type EngineWireReply = Omit<
	EngineReply,
	'result' | 'balanceUpdates' | 'positions' | 'feeProfile' | 'feeVault'
> & {
	result?: string;
	balanceUpdates?: string;
	positions?: string;
	feeProfile?: string;
	feeVault?: string;
};

async function readFromEngineQueue() {
	while (1) {
		// read from queue
		const response = await (
			await subscriber
		).xReadGroup(
			BACKEND_CONSUMER_GROUP_ID,
			BACKEND_CONSUMER_GROUP_ID,
			[
				{
					key: 'to-backend',
					id: '>',
				},
			],
			{
				BLOCK: 0,
				COUNT: 1,
			},
		);

		if (!response) {
			console.log('Nothing found');
			continue;
		}

		const entry = response[0]!.messages[0]!;
		if (!entry) continue;

		try {
			// save engine reply
			const rawMessage = entry.message as EngineWireReply;

			// add result to engine reply
			const message = {
				...rawMessage,
				result: rawMessage.result
					? (JSON.parse(rawMessage.result) as Result)
					: undefined,
				balanceUpdates: rawMessage.balanceUpdates
					? (JSON.parse(rawMessage.balanceUpdates) as Record<string, string>)
					: undefined,
				positions: rawMessage.positions
					? (JSON.parse(rawMessage.positions) as EnginePosition[])
					: undefined,
				feeProfile: rawMessage.feeProfile
					? (JSON.parse(rawMessage.feeProfile) as UserFeeProfile)
					: undefined,
				feeVault: rawMessage.feeVault
					? (JSON.parse(rawMessage.feeVault) as FeeVaultSnapshot)
					: undefined,
			};

			const balanceEntries =
				message.status === 'accepted' && message.balanceUpdates
					? Object.entries(message.balanceUpdates)
					: [];

			if (balanceEntries.length > 0) {
				try {
					await Promise.all(
						balanceEntries.map(([userId, balance]) =>
							prisma.user.update({
								where: { id: userId },
								data: { balance },
							}),
						),
					);
				} catch (syncError) {
					console.error('Failed to sync settled user balances to DB', {
						entryId: entry.id,
						error: syncError,
					});
				}
			}

			const pending = getPendingReply(message.loopbackId);
			if (pending) {
				if (message.status === 'accepted' || message.status === 'rejected') {
					pending.resolve(message as EngineReply);
				} else {
					pending.reject(
						new Error('Engine returned an invalid response status'),
					);
				}

				deletePendingReply(message.loopbackId);
			}

			await (
				await subscriber
			).xAck('to-backend', BACKEND_CONSUMER_GROUP_ID, entry.id);
		} catch (e) {
			console.error('failed to handle engine reply', {
				entryId: entry.id,
				error: e,
			});
		}
	}
}

readFromEngineQueue();
