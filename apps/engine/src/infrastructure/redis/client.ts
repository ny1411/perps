import { createClient } from 'redis';
import { engineDetails } from './engineQueue/constants';

export const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

export const publisher = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

async function ensureGroup(stream: string, group: string) {
	try {
		await client.xGroupCreate(stream, group, '$', { MKSTREAM: true });
	} catch (error) {
		if (!(error instanceof Error) || !error.message.includes('BUSYGROUP')) {
			throw error;
		}
	}
}

const { ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP } = engineDetails;

await ensureGroup(ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP);
await ensureGroup('client-ws', 'client-ws');
