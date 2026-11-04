import type { ToEngine, EngineReply, Result } from 'commons';
import { createClient } from 'redis';

const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const subscriber = createClient().connect();

const loopbackResolves = new Map<string, (reply: EngineReply) => void>();

// create group to send engine result to backend
const BACKEND_CONSUMER_GROUP_ID = 'backend-' + Math.random();
await client.xGroupCreate('to-backend', BACKEND_CONSUMER_GROUP_ID, '$', {
	MKSTREAM: true,
});

type EngineWireReply = Omit<EngineReply, 'result'> & {
	result?: string;
};

export function loopback(message: ToEngine) {
	return new Promise<EngineReply>((resolve, reject) => {
		// save id to map
		const loopbackId = Math.random().toString();
		loopbackResolves.set(loopbackId, resolve);

		// send data to engine via queue
		client
			.xAdd('engine', '*', { loopbackId, ...message })
			.then(() => {})
			.catch((error) => {
				loopbackResolves.delete(loopbackId);
				reject(error);
			});

		// remove id if engine reply did not arrive after 10s
		setTimeout(() => {
			if (loopbackResolves.get(loopbackId)) {
				reject(new Error('Engine did not respond within 10 seconds'));
				loopbackResolves.delete(loopbackId);
			}
		}, 10000);
	});
}

async function main() {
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
			const message: EngineReply = {
				...rawMessage,
				result:
					rawMessage.result === undefined
						? undefined
						: (JSON.parse(rawMessage.result) as Result),
			};

			if (
				!message.status ||
				message.status === 'rejected' ||
				message.status !== 'accepted'
			) {
				throw new Error('Engine did not update user balance');
			}

			// if message.loopbackId exist in loopbackResolves, call resolve and then delete it
			const savedResolve = loopbackResolves.get(message.loopbackId);
			if (savedResolve) {
				savedResolve(message);
			}
			loopbackResolves.delete(message.loopbackId);

			await (
				await subscriber
			).xAck('to-backend', BACKEND_CONSUMER_GROUP_ID, entry.id);

			console.log(loopbackResolves);
		} catch (e) {
			console.error('failed to handle engine reply', {
				entryId: entry.id,
				error: e,
			});
		}
	}
}

main();
