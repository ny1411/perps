import { replayFromLastProcessedId } from './src/infrastructure/redis/engineQueue/replayEngineQueue';
import {
	sendBalanceDataToClientWebSocket,
	sendMarketDataToClientWebSocket,
} from './src/infrastructure/redis/clientWebSocketsPublisher';
import { readFromEngineQueue } from './src/infrastructure/redis/engineQueue/readFromEngineQueue';
import {
	restoreFromSnapshot,
	saveToSnapshots,
} from './src/infrastructure/snapshot/snapshot';

if (!process.env.SNAPSHOT_VERSION) throw new Error('SNAPSHOT_VERSION is required');
await restoreFromSnapshot();
await replayFromLastProcessedId();
console.log('Engine recovered and ready');
setInterval(
	() => {
		void saveToSnapshots().catch((error) =>
			console.error('Snapshot failed', error),
		);
	},
	10 * 60 * 1_000,
);

try {
	await Promise.all([
		readFromEngineQueue(),
		sendMarketDataToClientWebSocket(),
		sendBalanceDataToClientWebSocket(),
	]);
} catch (error) {
	console.error('Engine stopped to preserve recovery consistency', error);
	process.exit(1);
}
