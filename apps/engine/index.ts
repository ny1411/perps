import {
	sendBalanceDataToClientWebSocket,
	sendMarketDataToClientWebSocket,
} from './src/infrastructure/redis/clientWebSocketsPublisher';
import { readFromEngineQueue } from './src/infrastructure/redis/engineQueue/readFromEngineQueue';
import {
	restoreFromSnapshot,
	saveToSnapshots,
} from './src/infrastructure/snapshot/snapshot';

console.log('Engine started');

await restoreFromSnapshot();
setInterval(
	() => {
		saveToSnapshots();
	},
	10 * 60 * 1_000,
);

await Promise.all([
	readFromEngineQueue(),
	sendMarketDataToClientWebSocket(),
	sendBalanceDataToClientWebSocket(),
]);
