import type { LiquidationRecord } from 'commons';
import { join } from 'path';
import { writeFile, readFile, readdir, mkdir } from 'fs/promises';
import type {
	Ask,
	Bid,
	FeeVaultState,
	InsuranceFundState,
	MatchFill,
	Orderbook,
	Position,
	UserVolumeState,
} from '../../domain/order.types';
import {
	balances,
	fillsByMarket,
	insuranceFund,
	liquidationHistory,
	orderbooks,
	positions,
	userVolumes,
} from '../../domain/orderbook';
import { getFeeVaultSnapshot, restoreFeeVaultState } from '../../domain/fees';
import { restoreInsuranceFundState } from '../../domain/risk/insuranceFund';
import {
	DEFAULT_IMPACT_MARGIN_NOTIONAL,
	DEFAULT_MAX_LEVERAGE,
} from '../../domain/pricing/funding';
import { DEFAULT_FUNDING_PERIOD_HOURS } from '../../domain/pricing/markPrice';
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
	positions: [string, Position][];
	fillsByMarket: [string, MatchFill[]][];
	userVolumes?: [string, UserVolumeState][];
	feeVault?: FeeVaultState;
	insuranceFund?: InsuranceFundState;
	liquidationHistory?: LiquidationRecord[];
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

		const {
			fundingFeeRate: _fundingFeeRate,
			liquidationFeeRate: _liquidationFeeRate,
			...feeVaultData
		} = getFeeVaultSnapshot();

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
			positions: [...positions.entries()].map(([key, position]) => [
				key,
				{ ...position },
			]),
			fillsByMarket: [...fillsByMarket.entries()].map(([marketId, fills]) => [
				marketId,
				fills.map((fill) => ({ ...fill })),
			]),
			userVolumes: [...userVolumes.entries()].map(([userId, state]) => [
				userId,
				{
					latestTimestampMs: state.latestTimestampMs,
					entries: state.entries.map((entry) => ({ ...entry })),
				},
			]),
			feeVault: feeVaultData,
			insuranceFund: { ...insuranceFund },
			liquidationHistory: liquidationHistory.map((entry) => ({
				...entry,
				adlMatches: entry.adlMatches.map((match) => ({ ...match })),
			})),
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
				indexPrice: oldOrderbook.indexPrice ?? null,
				isOracleHealthy: oldOrderbook.isOracleHealthy ?? false,
				lastIndexUpdatedAt: oldOrderbook.lastIndexUpdatedAt ?? null,
				lastLiveReceiptMs: null,
				fundingRate: oldOrderbook.fundingRate ?? '0',
				fundingPeriodHours:
					oldOrderbook.fundingPeriodHours ?? DEFAULT_FUNDING_PERIOD_HOURS,
				maxLeverage: oldOrderbook.maxLeverage ?? DEFAULT_MAX_LEVERAGE,
				impactMarginNotional:
					oldOrderbook.impactMarginNotional ?? DEFAULT_IMPACT_MARGIN_NOTIONAL,
				lastFundingPeriodIndex: oldOrderbook.lastFundingPeriodIndex ?? null,
				lastFundingSettledAt: oldOrderbook.lastFundingSettledAt ?? null,
				nextFundingTimeMs: oldOrderbook.nextFundingTimeMs ?? null,
				premiumIndexSum: oldOrderbook.premiumIndexSum ?? '0',
				premiumWeightedSum: oldOrderbook.premiumWeightedSum ?? '0',
				premiumSampleCount: oldOrderbook.premiumSampleCount ?? 0,
				biasSamples: Array.isArray(oldOrderbook.biasSamples)
					? oldOrderbook.biasSamples
					: [],
				bids: new Map(bids),
				asks: new Map(asks),
			}),
		);
		orderbooks.splice(0, orderbooks.length, ...restoredOrderbooks);

		balances.clear();
		for (const [userId, balance] of snapshotData.balances) {
			balances.set(userId, balance);
		}

		positions.clear();
		for (const [key, position] of snapshotData.positions ?? []) {
			positions.set(key, {
				...position,
				cumulativeFunding: position.cumulativeFunding ?? '0',
			});
		}

		fillsByMarket.clear();
		for (const [marketId, fills] of snapshotData.fillsByMarket ?? []) {
			fillsByMarket.set(
				marketId,
				fills.map((fill) => ({ ...fill })),
			);
		}

		userVolumes.clear();
		for (const [userId, state] of snapshotData.userVolumes ?? []) {
			userVolumes.set(userId, {
				latestTimestampMs: state.latestTimestampMs,
				entries: Array.isArray(state.entries)
					? state.entries.map((entry) => ({ ...entry }))
					: [],
			});
		}

		restoreFeeVaultState(snapshotData.feeVault);
		restoreInsuranceFundState(
			snapshotData.insuranceFund,
			snapshotData.feeVault?.totalBalance,
			snapshotData.feeVault?.totalTradingFees,
			snapshotData.feeVault?.totalLiquidationFees,
		);
		liquidationHistory.splice(
			0,
			liquidationHistory.length,
			...(snapshotData.liquidationHistory ?? []).map((entry) => ({
				...entry,
				adlMatches: Array.isArray(entry.adlMatches)
					? entry.adlMatches.map((match) => ({ ...match }))
					: [],
			})),
		);

		setLastProcessedId(snapshotData.lastProcessedId);

		return restoredOrderbooks;
	} catch (e: any) {
		if (e.code === 'ENOENT') {
			console.error('JSON file not found');
		}
		console.error("Couldn't read from provided snapshot");
	}
}
