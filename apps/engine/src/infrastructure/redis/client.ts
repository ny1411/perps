import { createClient } from 'redis';

export const client = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

export const publisher = await createClient()
	.on('error', (e) => console.log('Redis client error: ', e))
	.connect();

/* 
run only once, when engine has to setup

client.xGroupCreate('engine', 'engine', '$', {
 	MKSTREAM: true,
 });

client.xGroupCreate('client-ws', 'client-ws', '$', {
 	MKSTREAM: true,
 });
*/
