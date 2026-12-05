import { prisma } from 'db';
import type {
	EnginePosition,
	EngineReply,
	InsuranceFundSnapshot,
	LiquidationRecord,
	Result,
} from 'commons';
import { BACKEND_CONSUMER_GROUP_ID, subscriber } from './redisClient';
import { deletePendingReply, getPendingReply } from '../pendingReply';

type EngineWireReply = Omit<
	EngineReply,
	'result' | 'balanceUpdates' | 'positions' | 'insuranceFund' | 'liquidations'
> & {
	result?: string;
	balanceUpdates?: string;
	positions?: string;
	insuranceFund?: string;
	liquidations?: string;
};

export function parseEngineWireReply(rawMessage: EngineWireReply): EngineReply {
	return {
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
		insuranceFund: rawMessage.insuranceFund
			? (JSON.parse(rawMessage.insuranceFund) as InsuranceFundSnapshot)
			: undefined,
		liquidations: rawMessage.liquidations
			? (JSON.parse(rawMessage.liquidations) as LiquidationRecord[])
			: undefined,
	};
}

export async function syncSettledBalancesToDb(
	message: Pick<EngineReply, 'status' | 'balanceUpdates'>,
	entryId: string,
): Promise<void> {
	const balanceEntries =
		message.status === 'accepted' && message.balanceUpdates
			? Object.entries(message.balanceUpdates)
			: [];

	if (balanceEntries.length === 0) return;

	const results = await Promise.allSettled(
		balanceEntries.map(([userId, balance]) =>
			prisma.user.update({
				where: { id: userId },
				data: { balance },
			}),
		),
	);

	results.forEach((result, index) => {
		if (result.status === 'rejected') {
			const [userId] = balanceEntries[index]!;
			console.error('Failed to sync settled user balance to DB', {
				entryId,
				userId,
				error: result.reason,
			});
		}
	});
}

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
			const message = parseEngineWireReply(rawMessage);

			await syncSettledBalancesToDb(message, entry.id);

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

if (!process.env.SKIP_ENGINE_REPLY_LOOP) {
	void readFromEngineQueue();
}
