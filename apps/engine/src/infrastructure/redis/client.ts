import { createClient } from 'redis';
import { engineDetails } from './engineQueue/constants';

const redisOptions = process.env.REDIS_URL
	? { url: process.env.REDIS_URL }
	: undefined;

export const client = await createClient(redisOptions)
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

export const publisher = await createClient(redisOptions)
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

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
