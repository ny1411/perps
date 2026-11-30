import { deserializeEngineMessage } from 'commons';
import { processEngineMessage } from '../../../application/processEngineMessage';
import { client } from '../client';
import {
	engineDetails,
	getLastProcessedId,
	setLastProcessedId,
} from './constants';

function parseStreamId(id: string): [bigint, bigint] {
	const [ms = '0', seq = '0'] = id.split('-');
	return [BigInt(ms), BigInt(seq)];
}

function compareStreamIds(a: string, b: string): number {
	const [msA, seqA] = parseStreamId(a);
	const [msB, seqB] = parseStreamId(b);
	if (msA !== msB) return msA < msB ? -1 : 1;
	if (seqA !== seqB) return seqA < seqB ? -1 : 1;
	return 0;
}

export async function replayFromLastProcessedId() {
	const { ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP } = engineDetails;

	let lastProcessedId = getLastProcessedId();
	if (!lastProcessedId) return;

	const latestEntries = await client.xRevRange(ENGINE_STREAM_KEY, '+', '-', {
		COUNT: 1,
	});
	const latestEntry = latestEntries?.[0];

	if (!latestEntry) {
		console.warn(
			'Engine stream is empty while snapshot exists; skipping replay',
			{ lastProcessedId },
		);
	} else if (compareStreamIds(latestEntry.id, lastProcessedId) < 0) {
		throw new Error(
			`Snapshot lastProcessedId (${lastProcessedId}) is ahead of Redis stream head (${latestEntry.id})`,
		);
	}

	while (true) {
		const entries = await client.xRange(
			ENGINE_STREAM_KEY,
			`(${lastProcessedId}`,
			'+',
			{
				COUNT: 100,
			},
		);

		if (!entries || entries.length === 0) break;

		for (const entry of entries) {
			const message = deserializeEngineMessage(
				entry.message as Record<string, string>,
			);

			await processEngineMessage(message, { isReplay: true });
			await client.xAck(ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP, entry.id);
			setLastProcessedId(entry.id);
			lastProcessedId = entry.id;
		}
	}

	await client.xGroupSetId(
		ENGINE_STREAM_KEY,
		ENGINE_CONSUMER_GROUP,
		lastProcessedId,
	);
}
