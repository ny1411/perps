import { createClient } from 'redis';
import type { EngineReply } from 'commons';

const redisOptions = process.env.REDIS_URL
	? { url: process.env.REDIS_URL }
	: undefined;

export const client = await createClient(redisOptions)
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

// create group to send engine result to backend
// Stable identity resumes unacknowledged balance updates after backend restart.
export const BACKEND_CONSUMER_GROUP_ID = 'backend';
try {
	await client.xGroupCreate('to-backend', BACKEND_CONSUMER_GROUP_ID, '0-0', {
		MKSTREAM: true,
	});
} catch (e) {
	if (!(e instanceof Error) || !e.message.includes('BUSYGROUP')) {
		throw e;
	}
}

export const subscriber = createClient(redisOptions).connect();
