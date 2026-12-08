import { type ToEngine } from 'commons';
import { processEngineMessage } from '../../application/processEngineMessage';
import {
	getLastProcessedId,
	setLastProcessedId,
} from '../redis/engineQueue/constants';
import {
	captureEngineState,
	restoreEngineState,
	type EngineSnapshot,
} from '../snapshot/state';
import { collectOutbound, type OutboundMessage } from './outbox';
import { expirationReason } from './policy';
import { failEngine, withEngineLock } from './lock';

export type CommandEntry = {
	id: string;
	message: ToEngine & { loopbackId: string };
};
export type Commit = {
	id: string;
	previousId: string;
	state: EngineSnapshot;
	outbound: OutboundMessage[];
	message: CommandEntry['message'];
};

export async function executeAndCommit(
	entry: CommandEntry,
	commit: (record: Commit) => Promise<void>,
	clock: () => number = Date.now,
) {
	return withEngineLock(async () => {
		const previousId = getLastProcessedId() ?? '0-0';
		const before = captureEngineState(previousId);
		const outbound: OutboundMessage[] = [];
		try {
			const reason = expirationReason(entry.message, entry.id, clock());
			if (reason) {
				if (entry.message.loopbackId)
					outbound.push({
						stream: 'to-backend',
						payload: {
							loopbackId: entry.message.loopbackId,
							status: 'rejected',
							message: reason,
							code:
								reason === 'Operation expired'
									? 'OPERATION_EXPIRED'
									: 'STALE_ORACLE',
						},
					});
			} else {
				await collectOutbound(outbound, () =>
					processEngineMessage(entry.message),
				);
			}
			// State and outbound effects are committed together, before any success is observable.
			await commit({
				id: entry.id,
				previousId,
				state: captureEngineState(entry.id),
				outbound,
				message: entry.message,
			});
			setLastProcessedId(entry.id);
		} catch (error) {
			restoreEngineState(before, false);
			// Commit acknowledgement may have been lost. Stop; recovery determines the outcome.
			failEngine(error);
			throw error;
		}
	});
}
