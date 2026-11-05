import type { ToEngine, EngineReply, Result } from 'commons';
import { createClient } from 'redis';

const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const subscriber = createClient().connect();

const loopbackResolves = new Map<
	string,
	{ resolve: (reply: EngineReply) => void; reject: (error: Error) => void }
>();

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
		loopbackResolves.set(loopbackId, { resolve, reject });

		// send data to engine via queue
		let streamEntryId: string | undefined;
		client
			.xAdd('engine', '*', { loopbackId, ...message })
			.then((id) => {
				streamEntryId = id;
			})
			.catch((error) => {
				loopbackResolves.delete(loopbackId);
				reject(
					error instanceof Error
						? error
						: new Error('Failed to send message to engine'),
				);
			});

		// remove id if engine reply did not arrive after 10s
		setTimeout(() => {
			const pending = loopbackResolves.get(loopbackId);
			if (!pending) return;

			console.log('1');
			if (pending) {
				loopbackResolves.delete(loopbackId);
				pending.reject(new Error('Engine did not respond within 10 seconds'));
			}
			console.log('2');

			if (streamEntryId) {
				void client.xDel('engine', streamEntryId).catch(console.error);
			}
			console.log('2');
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
			const message = {
				...rawMessage,
				result:
					rawMessage.result === undefined
						? undefined
						: (JSON.parse(rawMessage.result) as Result),
			};

			const pending = loopbackResolves.get(message.loopbackId);
			if (pending) {
				if (message.status !== 'accepted' && message.status !== 'rejected') {
					pending.reject(
						new Error('Engine returned an invalid response status'),
					);
				} else {
					pending.resolve(message as EngineReply);
				}
				loopbackResolves.delete(message.loopbackId);
			}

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
