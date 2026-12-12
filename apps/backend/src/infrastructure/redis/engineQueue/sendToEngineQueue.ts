import {
	ENGINE_COMMAND_DEADLINE_MS,
	serializeEngineMessage,
	type EngineReply,
	type ToEngine,
} from 'commons';
import { client } from './redisClient';
import {
	deletePendingReply,
	getPendingReply,
	setPendingReply,
} from '../pendingReply';

export function sendToEngineQueue(message: ToEngine) {
	return new Promise<EngineReply>((resolve, reject) => {
		const loopbackId = crypto.randomUUID();
		const submittedAt = Date.now();
		const envelope = {
			...message,
			loopbackId,
			submittedAt: String(submittedAt),
			...(message.messageType === 'cancel_order'
				? {}
				: {
						expiresAt: String(submittedAt + ENGINE_COMMAND_DEADLINE_MS),
					}),
		};
		const timeout = setTimeout(() => {
			const pending = getPendingReply(loopbackId);
			deletePendingReply(loopbackId);
			pending?.reject(new Error('Engine timed out'));
		}, ENGINE_COMMAND_DEADLINE_MS);
		setPendingReply(loopbackId, { resolve, reject, timeout });

		// Register status and enqueue together. A reply timeout never deletes history.
		client
			.multi()
			.xAdd('engine', '*', serializeEngineMessage(envelope))
			.exec()
			.catch((error: unknown) => {
				deletePendingReply(loopbackId);
				// A lost enqueue acknowledgement is ambiguous too; do not claim failure.
				reject(new Error('Could not confirm command submission.'));
				console.error('Could not confirm engine command enqueue', error);
			});
	});
}
