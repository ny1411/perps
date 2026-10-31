import type { ToEngine, EngineReply, Result } from 'commons';
import { createClient } from 'redis';

const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const subscriber = createClient().connect();

const loopbackResolves = new Map<string, (reply: EngineReply) => void>();

const BACKEND_CONSUMER_GROUP_ID = 'backend-' + Math.random();

await client.xGroupCreate('to-backend', BACKEND_CONSUMER_GROUP_ID, '$', {
	MKSTREAM: true,
});

type EngineWireReply = Omit<EngineReply, 'result'> & {
	result?: string;
};

export function loopback(message: ToEngine) {
	return new Promise<EngineReply>((resolve, reject) => {
		const loopbackId = Math.random().toString();

		// save id to map
		loopbackResolves.set(loopbackId, resolve);
		client
			.xAdd('engine', '*', { loopbackId, ...message })
			.then(() => {})
			.catch((error) => {
				loopbackResolves.delete(loopbackId);
				reject(error);
			});
		setTimeout(() => {
			if (loopbackResolves.get(loopbackId)) {
				reject(new Error('Engine did not respond within 10 seconds'));
				loopbackResolves.delete(loopbackId); // remove id if unused for 10s
			}
		}, 10000);
	});
}

async function main() {
	while (1) {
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
			const rawMessage = entry.message as EngineWireReply;
			const message: EngineReply = {
				...rawMessage,
				result:
					rawMessage.result === undefined
						? undefined
						: (JSON.parse(rawMessage.result) as Result),
			};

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
