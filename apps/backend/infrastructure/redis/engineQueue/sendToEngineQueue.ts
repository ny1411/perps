import type { EngineReply, ToEngine } from 'commons';
import { client } from './redisClient';
import {
	deletePendingReply,
	getPendingReply,
	setPendingReply,
} from '../pendingReply';

export function sendToEngineQueue(message: ToEngine) {
	return new Promise<EngineReply>((resolve, reject) => {
		// save id to map
		const loopbackId = Math.random().toString();
		setPendingReply(loopbackId, { resolve, reject });

		// send data to engine via queue
		let streamEntryId: string | undefined;
		client
			.xAdd('engine', '*', { loopbackId, ...message })
			.then((id) => {
				streamEntryId = id;
			})
			.catch((error) => {
				deletePendingReply(loopbackId);
				reject(
					error instanceof Error
						? error
						: new Error('Failed to send message to engine'),
				);
			});

		// remove id if engine reply did not arrive after 10s
		setTimeout(() => {
			const pending = getPendingReply(loopbackId);
			deletePendingReply(loopbackId);

			pending?.reject(new Error('Engine did not respond within 10 seconds'));

			if (streamEntryId) {
				void client.xDel('engine', streamEntryId).catch(console.error);
			}
		}, 10000);
	});
}
