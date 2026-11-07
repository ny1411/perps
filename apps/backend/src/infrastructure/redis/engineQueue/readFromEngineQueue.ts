import type { EngineReply, Result } from 'commons';
import { BACKEND_CONSUMER_GROUP_ID, subscriber } from './redisClient';
import { deletePendingReply, getPendingReply } from '../pendingReply';

type EngineWireReply = Omit<EngineReply, 'result'> & {
	result?: string;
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
				result:
					rawMessage.result === undefined
						? undefined
						: (JSON.parse(rawMessage.result) as Result),
			};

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
