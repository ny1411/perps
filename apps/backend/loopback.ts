import type { ToEngine } from 'commons';
import { createClient } from 'redis';

const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const subscriber = createClient().connect();

const loopbackResolves = new Map<string, () => void>();

const BACKEND_CONSUMER_GROUP_ID = 'backend-' + Math.random();

client.xGroupCreate('to-backend', BACKEND_CONSUMER_GROUP_ID, '$', {
	MKSTREAM: true,
});

export function loopback(message: ToEngine) {
	return new Promise<void>(async (resolve, reject) => {
		const loopbackId = Math.random().toString();
		await client.xAdd('engine', '*', { loopbackId, ...message });

		// save id to map
		loopbackResolves.set(loopbackId, () => resolve());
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

		console.log('4444');

		const message: { loopbackId: string } & ToEngine =
			response[0]!.messages[0].message;

		console.log(message);

		// if message.loopbackId exist in loopbackResolves, call it and then delete it
		loopbackResolves.get(message.loopbackId)?.();
		loopbackResolves.delete(message.loopbackId);

		console.log(loopbackResolves);
	}
}

main();
