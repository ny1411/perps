import { prisma } from 'db';
import type { EngineReply } from 'commons';
import { BACKEND_CONSUMER_GROUP_ID, subscriber } from './redisClient';
import { deletePendingReply, getPendingReply } from '../pendingReply';

import {
	parseEngineWireReply,
	type EngineWireReply,
} from './parseEngineWireReply';
export { parseEngineWireReply } from './parseEngineWireReply';

export async function syncSettledBalancesToDb(
	message: Pick<EngineReply, 'status' | 'balanceUpdates'>,
	entryId: string,
	strict = false,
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
	if (strict && results.some((result) => result.status === 'rejected')) {
		throw new Error('Balance projection incomplete; retaining reply for retry');
	}
}

export async function readNextEngineReply(
	connection: Awaited<typeof subscriber>,
) {
	// Retry the unresolved prefix before taking any newer balance updates.
	let response = await connection.xReadGroup(
		BACKEND_CONSUMER_GROUP_ID,
		BACKEND_CONSUMER_GROUP_ID,
		[{ key: 'to-backend', id: '0' }],
		{ COUNT: 1 },
	);
	if (!response?.[0]?.messages.length) {
		response = await connection.xReadGroup(
			BACKEND_CONSUMER_GROUP_ID,
			BACKEND_CONSUMER_GROUP_ID,
			[{ key: 'to-backend', id: '>' }],
			{ COUNT: 1, BLOCK: 0 },
		);
	}

	return response;
}

export async function handleEngineReply(
	entry: { id: string; message: Record<string, string> },
	connection: Awaited<typeof subscriber>,
) {
	// save engine reply
	const rawMessage = entry.message as EngineWireReply;
	const message = parseEngineWireReply(rawMessage);

	await syncSettledBalancesToDb(message, entry.id, true);

	const pending = getPendingReply(message.loopbackId);
	if (pending) {
		if (message.status === 'accepted' || message.status === 'rejected') {
			pending.resolve(message as EngineReply);
		} else {
			pending.reject(new Error('Engine returned an invalid response status'));
		}

		deletePendingReply(message.loopbackId);
	}

	await connection.xAck('to-backend', BACKEND_CONSUMER_GROUP_ID, entry.id);
}

async function readFromEngineQueue() {
	while (1) {
		const connection = await subscriber;
		const response = await readNextEngineReply(connection);

		if (!response) {
			console.log('Nothing found');
			continue;
		}

		const entry = response[0]?.messages[0];
		if (!entry) continue;

		try {
			await handleEngineReply(entry, connection);
		} catch (e) {
			console.error('failed to handle engine reply', {
				entryId: entry.id,
				error: e,
			});
			await new Promise((resolve) => setTimeout(resolve, 1000));
		}
	}
}

if (!process.env.SKIP_ENGINE_REPLY_LOOP) {
	void readFromEngineQueue().catch((error) => {
		console.error('Backend reply consumer stopped', error);
		process.exit(1);
	});
}
