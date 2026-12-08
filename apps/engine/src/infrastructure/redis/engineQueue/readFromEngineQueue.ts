import { deserializeEngineMessage } from 'commons';
import { client } from '../client';
import { engineDetails } from './constants';
import { executeAndCommit } from '../../recovery/processor';
import { commitToRedis } from '../../recovery/journal';

export async function readFromEngineQueue() {
	const { ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP, ENGINE_CONSUMER_NAME } =
		engineDetails;
	while (true) {
		const response = await client.xReadGroup(
			ENGINE_CONSUMER_GROUP,
			ENGINE_CONSUMER_NAME,
			[{ key: ENGINE_STREAM_KEY, id: '>' }],
			{ BLOCK: 0, COUNT: 1 },
		);
		const entry = response?.[0]?.messages[0];
		if (!entry) continue;
		// Unexpected failures stop the engine. Never advance a checkpoint past a hole.
		await executeAndCommit(
			{
				id: entry.id,
				message: deserializeEngineMessage(entry.message),
			},
			commitToRedis,
		);
		await client.xAck(ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP, entry.id);
	}
}
