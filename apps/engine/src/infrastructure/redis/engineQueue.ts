import type { ToEngine } from 'commons';

import { client } from './client';
import { processEngineMessage } from '../../application/processEngineMessage';
import { processClientWebSocketMarketMessage } from '../../application/processClientWebSocketMarketMessage';
import { processClientWebSocketBalanceMessage } from '../../application/processClientWebSocketBalanceMessage';

export async function startEngineQueue() {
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
