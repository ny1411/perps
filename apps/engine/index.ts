import {
	sendToClientWebSocket,
	startEngineQueue,
} from './src/infrastructure/redis/engineQueue';

console.log('Engine started');

await Promise.all([startEngineQueue(), sendToClientWebSocket()]);
