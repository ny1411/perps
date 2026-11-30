import { deserializeEngineMessage } from 'commons';
import { client } from '../client';
import { processEngineMessage } from '../../../application/processEngineMessage';
import { replayFromLastProcessedId } from './replayEngineQueue';
import { engineDetails, setLastProcessedId } from './constants';

export async function readFromEngineQueue() {
	const { ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP, ENGINE_CONSUMER_NAME } =
		engineDetails;

	await replayFromLastProcessedId();

	while (1) {
		const response = await client.xReadGroup(
			ENGINE_CONSUMER_GROUP,
			ENGINE_CONSUMER_NAME,
			[
				{
					key: ENGINE_STREAM_KEY,
					id: '>',
				},
			],
			{
				BLOCK: 0,
				COUNT: 1,
			},
		);

		if (!response) {
			console.log('Nothing found');
			continue;
		}

		const entry = response[0]!.messages[0]!;

		const message = deserializeEngineMessage(
			entry.message as Record<string, string>,
		);

		try {
			await processEngineMessage(message);
			await client.xAck(ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP, entry.id);
			setLastProcessedId(entry.id);
		} catch (e) {
			console.error('Failed to process engine message', {
				entryId: entry.id,
				e,
			});
		}
	}
}
