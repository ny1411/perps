import { deserializeEngineMessage, ENGINE_COMMITS_STREAM } from 'commons';
import { client } from '../client';
import { engineDetails, getLastProcessedId } from './constants';
import { restoreEngineState, type EngineSnapshot } from '../../snapshot/state';
import { executeAndCommit } from '../../recovery/processor';
import { commitToRedis } from '../../recovery/journal';

export function compareStreamIds(a: string, b: string): number {
	const [am, as = '0'] = a.split('-');
	const [bm, bs = '0'] = b.split('-');
	if (BigInt(am!) !== BigInt(bm!)) return BigInt(am!) < BigInt(bm!) ? -1 : 1;
	return BigInt(as) < BigInt(bs) ? -1 : BigInt(as) > BigInt(bs) ? 1 : 0;
}

export async function replayFromLastProcessedId() {
	const { ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP } = engineDetails;
	let cursor = getLastProcessedId() ?? '0-0';

	// Restore committed effects, not commands: deadlines, fills, UUIDs, funding, and
	// liquidation decisions must never be recomputed against today's clock.
	while (true) {
		const records = await client.xRange(
			ENGINE_COMMITS_STREAM,
			`(${cursor}`,
			'+',
			{ COUNT: 100 },
		);
		if (!records?.length) break;
		for (const record of records) {
			if (record.message.previousId !== cursor) {
				throw new Error(`Non-contiguous recovery journal after ${cursor}`);
			}
			const state = JSON.parse(record.message.state!) as EngineSnapshot;
			if (
				state.lastProcessedId !== record.id ||
				state.version !== process.env.SNAPSHOT_VERSION
			) {
				throw new Error('Invalid committed engine state');
			}
			restoreEngineState(state);
			cursor = record.id;
		}
	}

	const info = await client.xInfoStream(ENGINE_STREAM_KEY);
	// The last surviving entry can be older than the snapshot after historic XDELs.
	// last-generated-id still proves Redis had reached the checkpoint.
	if (compareStreamIds(info['last-generated-id'], cursor) < 0) {
		throw new Error(
			`Redis engine history is behind recovered checkpoint ${cursor}`,
		);
	}

	if (compareStreamIds(info['max-deleted-entry-id'], cursor) > 0) {
		throw new Error(
			'Deleted engine history extends beyond the recovered checkpoint',
		);
	}

	// Entries without committed outcomes are first executions, even during startup.
	while (true) {
		const entries = await client.xRange(ENGINE_STREAM_KEY, `(${cursor}`, '+', {
			COUNT: 100,
		});
		if (!entries?.length) break;
		for (const entry of entries) {
			await executeAndCommit(
				{
					id: entry.id,
					message: deserializeEngineMessage(entry.message),
				},
				commitToRedis,
			);
			await client.xAck(ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP, entry.id);
			cursor = entry.id;
		}
	}
	// A crash can occur after commit/snapshot but before XACK. Retire only the
	// pending prefix whose effects have now been restored.
	while (cursor !== '0-0') {
		const pending = await client.xPendingRange(
			ENGINE_STREAM_KEY,
			ENGINE_CONSUMER_GROUP,
			'-',
			cursor,
			100,
		);
		if (!pending.length) break;
		await client.xAck(
			ENGINE_STREAM_KEY,
			ENGINE_CONSUMER_GROUP,
			pending.map((entry) => entry.id),
		);
	}
	await client.xGroupSetId(ENGINE_STREAM_KEY, ENGINE_CONSUMER_GROUP, cursor);
}
