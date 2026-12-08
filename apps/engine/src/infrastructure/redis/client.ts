import { createClient } from 'redis';
import { bufferedXAdd } from '../recovery/outbox';
import { engineDetails } from './engineQueue/constants';

export const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

const rawPublisher = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

export const publisher = {
	xAdd(stream: string, id: string, payload: Record<string, string>) {
		return bufferedXAdd(
			(key, entryId, value) => rawPublisher.xAdd(key, entryId, value),
			stream,
			id,
			payload,
		);
	},
};

async function ensureGroup(stream: string, group: string, start = '$') {
	try {
		await client.xGroupCreate(stream, group, start, { MKSTREAM: true });
	} catch (error) {
		if (!(error instanceof Error) || !error.message.includes('BUSYGROUP')) {
			throw error;
		}
	}
}

const { ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP } = engineDetails;

await ensureGroup(ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP, '0-0');
await ensureGroup('client-ws', 'client-ws');
