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
import { failEngine, withEngineLock } from './lock';

export type CommandEntry = {
	id: string;
	message: ToEngine & { loopbackId: string };
};
export type Commit = {
	id: string;
	previousId: string;
	state: EngineSnapshot;
	message: CommandEntry['message'];
};

export async function executeAndCommit(entry: CommandEntry) {
	return withEngineLock(async () => {
		const previousId = getLastProcessedId() ?? '0-0';
		const before = captureEngineState(previousId);
		try {
			await processEngineMessage(entry.message);
			setLastProcessedId(entry.id);
		} catch (error) {
			restoreEngineState(before, false);

			// Stop engine
			failEngine(error);
			throw error;
		}
	});
}
