import { ENGINE_COMMITS_STREAM, ENGINE_OPERATIONS_KEY } from 'commons';
import { client } from '../redis/client';
import type { Commit } from './processor';
import { COMMIT_SCRIPT } from './commitScript';

export function serializeCommit(record: Commit) {
	const reply = record.outbound.find(
		(item) =>
			item.stream === 'to-backend' &&
			item.payload.loopbackId === record.message.loopbackId,
	);
	return JSON.stringify({
		id: record.id,
		previousId: record.previousId,
		state: JSON.stringify(record.state),
		operationId:
			record.message.loopbackId && reply ? record.message.loopbackId : '',
		operation: reply
			? JSON.stringify({
					userId: 'userId' in record.message ? record.message.userId : null,
					reply: reply.payload,
					command: record.message,
				})
			: '',
		outbound: record.outbound,
	});
}

export async function commitToRedis(record: Commit) {
	await client.withCommandOptions({ timeout: 10_000 }).eval(COMMIT_SCRIPT, {
		keys: [
			ENGINE_COMMITS_STREAM,
			ENGINE_OPERATIONS_KEY,
			'to-backend',
			'client-ws',
			'engine',
		],
		arguments: [serializeCommit(record)],
	});
}
