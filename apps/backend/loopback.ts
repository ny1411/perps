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
				reject();
				// remove id if unused for 10s
				loopbackResolves.delete(loopbackId);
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
				BLOCK: 1000,
				COUNT: 1,
			},
		);

		if (!response) {
			console.log('Nothing found');
			continue;
		}

		const message: { loopbackId: string } & ToEngine =
			response[0]!.messages[0].message;

		// if message.loopbackId exist in loopbackResolves, call it and then delete it
		loopbackResolves.get(message.loopbackId)?.();
		loopbackResolves.delete(message.loopbackId);
	}
}

main();
