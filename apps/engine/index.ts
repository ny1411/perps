import { startEngineQueue } from './src/infrastructure/redis/engineQueue';

console.log('Engine started');

await startEngineQueue();
