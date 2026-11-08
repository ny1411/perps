import { createClient } from 'redis';
import type { EngineReply } from 'commons';

export const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

// create group to send engine result to backend
export const BACKEND_CONSUMER_GROUP_ID = 'backend-' + Math.random();
try {
	await client.xGroupCreate('to-backend', BACKEND_CONSUMER_GROUP_ID, '$', {
		MKSTREAM: true,
	});
} catch (e) {
	if (!(e instanceof Error) || !e.message.includes('BUSYGROUP')) {
		throw e;
	}
}

export const subscriber = createClient().connect();
