import { join } from 'path';
import { mkdir, open, readFile, readdir, rename } from 'fs/promises';
import { getLastProcessedId } from '../redis/engineQueue/constants';
import { withEngineLock } from '../recovery/lock';
import {
	captureEngineState,
	restoreEngineState,
	type EngineSnapshot,
} from './state';

const dataDir = join(import.meta.dir, 'data');

export async function saveToSnapshots() {
	return withEngineLock(async () => {
		const id = getLastProcessedId();
		if (!id) return;
		const snapshot = captureEngineState(id);
		await mkdir(dataDir, { recursive: true });
		const target = join(dataDir, `snapshot-${Date.now()}.json`);
		const temporary = target + '.tmp';
		const file = await open(temporary, 'w');
		try {
			await file.writeFile(JSON.stringify(snapshot, null, 2), 'utf8');
			await file.sync();
		} finally {
			await file.close();
		}
		await rename(temporary, target);
	});
}

export async function restoreFromSnapshot() {
	let names: string[];
	try {
		names = await readdir(dataDir);
	} catch (error: any) {
		if (error.code === 'ENOENT') return;
		throw error;
	}
	const latest = names
		.filter((name) => /^snapshot-\d+\.json$/.test(name))
		.sort()
		.at(-1);
	if (!latest) return;
	const snapshot = JSON.parse(
		await readFile(join(dataDir, latest), 'utf8'),
	) as EngineSnapshot;
	if (
		!process.env.SNAPSHOT_VERSION ||
		!snapshot.version ||
		snapshot.version !== process.env.SNAPSHOT_VERSION ||
		!/^\d+-\d+$/.test(snapshot.lastProcessedId) ||
		!Array.isArray(snapshot.orderbooks) ||
		!Array.isArray(snapshot.balances) ||
		!Number.isFinite(Number(snapshot.timestamp)) ||
		Number(snapshot.timestamp) > Date.now()
	)
		throw new Error(
			'Invalid engine snapshot; refusing to start with partial state',
		);
	return restoreEngineState(snapshot);
}
