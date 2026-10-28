import type { ToEngine, EngineReply } from 'commons';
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

		const message: EngineReply = response[0]!.messages[0].message;

		// if message.loopbackId exist in loopbackResolves, call resolve and then delete it
		const savedResponse = loopbackResolves.get(message.loopbackId);
		if (savedResponse) {
			savedResponse(message);
		}
		loopbackResolves.delete(message.loopbackId);

		await (
			await subscriber
		).xAck(
			'to-backend',
			BACKEND_CONSUMER_GROUP_ID,
			response[0]!.messages[0]!.id,
		);

		console.log(loopbackResolves);
	}
}

main();
