import type { ToEngine } from 'commons';

import { client } from './client';
import { processEngineMessage } from '../../application/processEngineMessage';
import { processClientWebSocketMarketMessage } from '../../application/processClientWebSocketMarketMessage';
import { processClientWebSocketBalanceMessage } from '../../application/processClientWebSocketBalanceMessage';

export let lastProcessedId: string | null = null;

export function setLastProcessedId(id: string | null) {
	lastProcessedId = id;
}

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

async function replayFromLastProcessedId() {
	if (!lastProcessedId) return;

	const latestEntries = await client.xRevRange('engine', '+', '-', {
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
		const entries = await client.xRange('engine', `(${lastProcessedId}`, '+', {
			COUNT: 100,
		});

		if (!entries || entries.length === 0) break;

		for (const entry of entries) {
			const message = entry.message as unknown as {
				loopbackId: string;
			} & ToEngine;

			await processEngineMessage(message);
			await client.xAck('engine', 'engine', entry.id);
			lastProcessedId = entry.id;
		}
	}

	await client.xGroupSetId('engine', 'engine', lastProcessedId);
}

export async function startEngineQueue() {
	await replayFromLastProcessedId();

	while (1) {
		const response = await client.xReadGroup(
			'engine',
			'engine',
			[
				{
					key: 'engine',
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

		const message: {
			loopbackId: string;
		} & ToEngine = response[0]!.messages[0].message;

		try {
			await processEngineMessage(message);
			await client.xAck('engine', 'engine', entry.id);
			lastProcessedId = entry.id;
		} catch (e) {
			console.error('Failed to process engine message', {
				entryId: entry.id,
				e,
			});
		}
	}
}

export async function sendMarketDataToClientWebSocket() {
	setInterval(async () => {
		try {
			await processClientWebSocketMarketMessage();
		} catch (e) {
			console.error('Failed to process client-side web socket message');
		}
	}, 1000);
}

export async function sendBalanceDataToClientWebSocket() {
	setInterval(async () => {
		try {
			await processClientWebSocketBalanceMessage();
		} catch (e) {
			console.error('Failed to process client-side web socket message');
		}
	}, 1000);
}
