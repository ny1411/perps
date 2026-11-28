import { join } from 'path';
import { writeFile, readFile, readdir, mkdir } from 'fs/promises';
import type { Ask, Bid, Orderbook } from '../../domain/order.types';
import { balances, orderbooks } from '../../domain/orderbook';
import {
	getLastProcessedId,
	setLastProcessedId,
} from '../redis/engineQueue/constants';

type SerializedOrderbook = Omit<Orderbook, 'bids' | 'asks'> & {
	bids: [string, Bid][];
	asks: [string, Ask][];
};

type EngineSnapshot = {
	version: string;
	timestamp: string;
	lastProcessedId: string;
	orderbooks: SerializedOrderbook[];
	balances: [string, { available: string; locked: string }][];
};

async function saveSnapshotToJSONFile(data: EngineSnapshot) {
	try {
		const dataDir = join(__dirname, 'data');
		await mkdir(dataDir, { recursive: true });

		const timestamp = Date.now();
		const filePath = join(dataDir, `snapshot-${timestamp}.json`);

		await writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
	} catch (e) {
		console.error('Unable to create snapshot JSON file');
	}
}

async function getSnapshotJSONFileName() {
	const dataDir = join(__dirname, 'data');
	let fileNames: string[];
	try {
		fileNames = await readdir(dataDir);
	} catch (e: any) {
		if (e?.code === 'ENOENT') {
			return null;
		}
		throw e;
	}

	const latestFile = fileNames
		.filter((name) => name.startsWith('snapshot-') && name.endsWith('.json'))
		.sort((a, b) => b.localeCompare(a))[0];
	if (!latestFile) {
		return null;
	}

	return join(dataDir, latestFile);
}

export async function saveToSnapshots() {
	try {
		const lastProcessedId = getLastProcessedId();
		const snapshotVersion = process.env.SNAPSHOT_VERSION;
		if (!snapshotVersion || !lastProcessedId) {
			throw new Error('EngineSnapshot details not available');
		}

		let snapshot: EngineSnapshot = {
			version: snapshotVersion,
			timestamp: Date.now().toString(),
			lastProcessedId: lastProcessedId,
			orderbooks: orderbooks.map(({ bids, asks, ...remainingBookDetails }) => ({
				...remainingBookDetails,
				bids: [...bids.entries()],
				asks: [...asks.entries()],
			})),
			balances: [...balances.entries()].map(([userId, balance]) => [
				userId,
				{ ...balance },
			]),
		};

		await saveSnapshotToJSONFile(snapshot);
	} catch (e) {
		console.error('Unable to create snapshot for orderbook and balances data');
	}
}

export async function restoreFromSnapshot() {
	try {
		const filePath = await getSnapshotJSONFileName();
		if (!filePath) {
			console.warn('No snapshot found, starting with empty state');
			return;
		}

		const rawData = await readFile(filePath, 'utf-8');
		const snapshotData = JSON.parse(rawData) as EngineSnapshot;

		const snapshotVersion = process.env.SNAPSHOT_VERSION;
		if (!snapshotVersion) {
			throw new Error('SNAPSHOT_VERSION is not set');
		}
		if (
			!snapshotVersion ||
			!snapshotData ||
			!snapshotData.version ||
			!snapshotData.timestamp ||
			!snapshotData.lastProcessedId ||
			!/^\d+-\d+$/.test(snapshotData.lastProcessedId) ||
			!snapshotData.orderbooks ||
			!snapshotData.balances ||
			snapshotData.version !== snapshotVersion ||
			Number(snapshotData.timestamp) > Date.now()
		) {
			throw new Error('Invalid snapshot details');
		}

		const restoredOrderbooks: Orderbook[] = snapshotData.orderbooks.map(
			({ bids, asks, ...oldOrderbook }) => ({
				...oldOrderbook,
				bids: new Map(bids),
				asks: new Map(asks),
			}),
		);
		orderbooks.splice(0, orderbooks.length, ...restoredOrderbooks);

		balances.clear();
		for (const [userId, balance] of snapshotData.balances) {
			balances.set(userId, balance);
		}

		setLastProcessedId(snapshotData.lastProcessedId);

		return restoredOrderbooks;
	} catch (e: any) {
		if (e.code === 'ENOENT') {
			console.error('JSON file not found');
		}
		console.error("Couldn't read from provided snapshot");
	}
}
