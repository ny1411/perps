import {
	sendBalanceDataToClientWebSocket,
	sendMarketDataToClientWebSocket,
	startEngineQueue,
} from './src/infrastructure/redis/engineQueue';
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
	startEngineQueue(),
	sendMarketDataToClientWebSocket(),
	sendBalanceDataToClientWebSocket(),
]);
