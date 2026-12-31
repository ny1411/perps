import type { EngineOpenOrder } from 'commons';
import type { BookLevel } from './wsClient';

export type SkewMode = 'symmetric' | 'positive' | 'negative';

export interface TargetQuoteLevel {
	price: string;
	qty: string;
	priceNum: number;
	qtyNum: number;
}

export interface LadderDiff {
	immediateCancelOrderIds: string[];
	driftedCancelOrderIds: string[];
	missingCount: number;
	missingIndices: number[];
}

export interface PlannedTakerOrder {
	takerSide: 'buy' | 'sell';
	orderType: 'market' | 'limit';
	timeInForce: 'ioc';
	qty: string;
	price?: string;
}

const SKEW_MODES: SkewMode[] = ['symmetric', 'positive', 'negative'];

const BASE_LEVEL_BPS = [5, 11, 18, 27, 38, 52, 70];
const BASE_LEVEL_SIZE_WEIGHTS = [0.75, 0.9, 1.0, 1.15, 1.25, 1.35, 1.5];

function randomBetween(min: number, max: number, rng: () => number): number {
	return min + (max - min) * rng();
}

function getLevelBaseBps(index: number, count: number): number {
	if (count === BASE_LEVEL_BPS.length && BASE_LEVEL_BPS[index] !== undefined) {
		return BASE_LEVEL_BPS[index]!;
	}
	const ratio = count <= 1 ? 0 : index / (count - 1);
	return 5 + ratio * 65;
}

function getLevelSizeWeight(index: number, count: number): number {
	if (
		count === BASE_LEVEL_SIZE_WEIGHTS.length &&
		BASE_LEVEL_SIZE_WEIGHTS[index] !== undefined
	) {
		return BASE_LEVEL_SIZE_WEIGHTS[index]!;
	}
	const ratio = count <= 1 ? 0 : index / (count - 1);
	return 0.75 + ratio * 0.75;
}

/**
 * Picks price decimal precision scaled to the asset's mark price magnitude.
 */
export function getPriceDecimals(referencePrice: number): number {
	if (!Number.isFinite(referencePrice) || referencePrice <= 0) return 2;
	if (referencePrice >= 100) return 2;
	if (referencePrice >= 10) return 3;
	if (referencePrice >= 1) return 4;
	if (referencePrice >= 0.1) return 5;
	return 6;
}

/**
 * Picks quantity decimal precision scaled to the asset's price magnitude.
 */
export function getQtyDecimals(referencePrice: number): number {
	if (!Number.isFinite(referencePrice) || referencePrice <= 0) return 2;
	if (referencePrice >= 10_000) return 4;
	if (referencePrice >= 1_000) return 3;
	if (referencePrice >= 10) return 2;
	if (referencePrice >= 1) return 1;
	return 0;
}

export function formatFixedTrimmed(value: number, decimals: number): string {
	const fixed = value.toFixed(decimals);
	if (!fixed.includes('.')) return fixed;
	const trimmed = fixed.replace(/\.?0+$/, '');
	return trimmed === '-0' ? '0' : trimmed;
}

/**
 * Selects a randomized skew regime, favoring rotation away from the current mode.
 */
export function chooseNextSkewMode(
	current: SkewMode | null,
	rng: () => number = Math.random,
): SkewMode {
	const candidates = current
		? SKEW_MODES.filter((mode) => mode !== current)
		: SKEW_MODES;
	const idx = Math.min(
		candidates.length - 1,
		Math.floor(rng() * candidates.length),
	);
	return candidates[idx] ?? 'symmetric';
}

export function getSkewParameters(
	skew: SkewMode,
	side: 'buy' | 'sell',
	rng: () => number = Math.random,
): {
	spreadMultiplier: number;
	sizeMultiplier: number;
} {
	if (skew === 'symmetric') {
		return {
			spreadMultiplier: randomBetween(0.9, 1.1, rng),
			sizeMultiplier: randomBetween(0.85, 1.15, rng),
		};
	}

	const isFavoredSide =
		(skew === 'positive' && side === 'buy') ||
		(skew === 'negative' && side === 'sell');

	if (isFavoredSide) {
		return {
			spreadMultiplier: randomBetween(0.55, 0.8, rng),
			sizeMultiplier: randomBetween(2.5, 4.0, rng),
		};
	}

	return {
		spreadMultiplier: randomBetween(1.15, 1.55, rng),
		sizeMultiplier: randomBetween(0.25, 0.5, rng),
	};
}

/**
 * Generates `count` strictly monotonic, non-crossing resting limit levels around markPrice.
 */
export function generateQuoteLadder(params: {
	markPrice: number;
	side: 'buy' | 'sell';
	count: number;
	skew: SkewMode;
	baseNotionalUsd: number;
	maxDeviationPct: number;
	rng?: () => number;
}): TargetQuoteLevel[] {
	const {
		markPrice,
		side,
		count,
		skew,
		baseNotionalUsd,
		maxDeviationPct,
		rng = Math.random,
	} = params;

	if (!Number.isFinite(markPrice) || markPrice <= 0 || count <= 0) {
		return [];
	}

	const priceDecimals = getPriceDecimals(markPrice);
	const qtyDecimals = getQtyDecimals(markPrice);
	const tick = Math.pow(10, -priceDecimals);
	const minQty = Math.pow(10, -qtyDecimals);
	const minOffsetPct = Math.max(0.0002, (tick / markPrice) * 1.1);
	const safeMaxOffsetPct = Math.max(minOffsetPct * 2, maxDeviationPct);

	const { spreadMultiplier, sizeMultiplier } = getSkewParameters(
		skew,
		side,
		rng,
	);
	const levels: TargetQuoteLevel[] = [];
	let previousPrice: number | null = null;

	for (let i = 0; i < count; i += 1) {
		const baseOffsetPct = getLevelBaseBps(i, count) / 10_000;
		const levelJitter = randomBetween(0.85, 1.15, rng);
		const offsetPct = Math.min(
			safeMaxOffsetPct,
			Math.max(minOffsetPct, baseOffsetPct * spreadMultiplier * levelJitter),
		);

		const rawPrice =
			side === 'buy'
				? markPrice * (1 - offsetPct)
				: markPrice * (1 + offsetPct);

		let roundedPrice = Number(rawPrice.toFixed(priceDecimals));
		if (side === 'buy') {
			if (roundedPrice >= markPrice) {
				roundedPrice = Number((markPrice - tick).toFixed(priceDecimals));
			}
			if (previousPrice !== null && roundedPrice >= previousPrice) {
				roundedPrice = Number((previousPrice - tick).toFixed(priceDecimals));
			}
			roundedPrice = Math.max(tick, roundedPrice);
		} else {
			if (roundedPrice <= markPrice) {
				roundedPrice = Number((markPrice + tick).toFixed(priceDecimals));
			}
			if (previousPrice !== null && roundedPrice <= previousPrice) {
				roundedPrice = Number((previousPrice + tick).toFixed(priceDecimals));
			}
		}

		previousPrice = roundedPrice;

		const sizeWeight = getLevelSizeWeight(i, count);
		const qtyJitter = randomBetween(0.8, 1.25, rng);
		const notional = baseNotionalUsd * sizeWeight * sizeMultiplier * qtyJitter;
		const rawQty = Math.max(minQty, notional / roundedPrice);
		const roundedQty = Math.max(minQty, Number(rawQty.toFixed(qtyDecimals)));

		levels.push({
			price: formatFixedTrimmed(roundedPrice, priceDecimals),
			qty: formatFixedTrimmed(roundedQty, qtyDecimals),
			priceNum: roundedPrice,
			qtyNum: roundedQty,
		});
	}

	return levels;
}

/**
 * Compares live resting orders against the desired 7-level ladder around markPrice.
 * Crossed or excess orders cancel immediately; drifted orders cancel up to `maxRequotes`.
 */
export function diffOrderLadder(params: {
	existingOrders: EngineOpenOrder[];
	targetLadder: TargetQuoteLevel[];
	side: 'buy' | 'sell';
	markPrice: number;
	repriceThresholdBps: number;
	maxRequotes: number;
}): LadderDiff {
	const {
		existingOrders,
		targetLadder,
		side,
		markPrice,
		repriceThresholdBps,
		maxRequotes,
	} = params;

	const targetCount = targetLadder.length;
	const immediateCancelOrderIds: string[] = [];
	const validOrders: EngineOpenOrder[] = [];

	for (const order of existingOrders) {
		if (order.side !== side) {
			immediateCancelOrderIds.push(order.orderId);
			continue;
		}
		const orderPrice = Number(order.price);
		if (!Number.isFinite(orderPrice) || orderPrice <= 0) {
			immediateCancelOrderIds.push(order.orderId);
			continue;
		}
		const crossedMark =
			side === 'buy' ? orderPrice >= markPrice : orderPrice <= markPrice;
		if (crossedMark) {
			immediateCancelOrderIds.push(order.orderId);
			continue;
		}
		validOrders.push(order);
	}

	// Sort best-to-worst to match targetLadder slot order.
	validOrders.sort((a, b) => {
		const pa = Number(a.price);
		const pb = Number(b.price);
		return side === 'buy' ? pb - pa : pa - pb;
	});

	if (validOrders.length > targetCount) {
		const excess = validOrders.splice(targetCount);
		for (const extra of excess) {
			immediateCancelOrderIds.push(extra.orderId);
		}
	}

	const missingCount = Math.max(0, targetCount - validOrders.length);
	const missingIndices: number[] = [];
	for (let i = validOrders.length; i < targetCount; i += 1) {
		missingIndices.push(i);
	}

	const driftedCancelOrderIds: string[] = [];
	const thresholdPct = repriceThresholdBps / 10_000;

	for (let i = 0; i < validOrders.length; i += 1) {
		if (driftedCancelOrderIds.length >= maxRequotes) break;
		const existing = validOrders[i]!;
		const existingPrice = Number(existing.price);
		let minDriftPct = Infinity;
		for (const target of targetLadder) {
			const driftPct = Math.abs(existingPrice - target.priceNum) / markPrice;
			if (driftPct < minDriftPct) {
				minDriftPct = driftPct;
			}
		}
		if (minDriftPct > thresholdPct) {
			driftedCancelOrderIds.push(existing.orderId);
		}
	}

	return {
		immediateCancelOrderIds,
		driftedCancelOrderIds,
		missingCount,
		missingIndices,
	};
}

/**
 * Plans a taker order that can sweep 1 to 3 top levels inside mark-price bounds.
 */
export function planTakerOrder(params: {
	markPrice: number;
	bestBid: BookLevel | null;
	bestAsk: BookLevel | null;
	bidLevels?: BookLevel[];
	askLevels?: BookLevel[];
	skew: SkewMode;
	maxTakerDeviationPct: number;
	rng?: () => number;
}): PlannedTakerOrder | null {
	const {
		markPrice,
		bestBid,
		bestAsk,
		bidLevels,
		askLevels,
		skew,
		maxTakerDeviationPct,
		rng = Math.random,
	} = params;

	if (!Number.isFinite(markPrice) || markPrice <= 0) return null;

	const buyProbability =
		skew === 'positive' ? 0.8 : skew === 'negative' ? 0.2 : 0.5;
	const preferredSide: 'buy' | 'sell' =
		rng() < buyProbability ? 'buy' : 'sell';

	const isWithinBand = (level: BookLevel | null): level is BookLevel => {
		if (!level || level.price <= 0 || level.size <= 0) return false;
		return Math.abs(level.price - markPrice) / markPrice <= maxTakerDeviationPct;
	};

	const resolveOppositeLevels = (side: 'buy' | 'sell'): BookLevel[] => {
		const rawLevels =
			side === 'buy'
				? (askLevels && askLevels.length > 0 ? askLevels : bestAsk ? [bestAsk] : [])
				: (bidLevels && bidLevels.length > 0 ? bidLevels : bestBid ? [bestBid] : []);
		return rawLevels.filter((level) => isWithinBand(level)).slice(0, 3);
	};

	let takerSide = preferredSide;
	let targetLevels = resolveOppositeLevels(takerSide);

	if (targetLevels.length === 0) {
		takerSide = preferredSide === 'buy' ? 'sell' : 'buy';
		targetLevels = resolveOppositeLevels(takerSide);
		if (targetLevels.length === 0) {
			return null;
		}
	}

	const topLevel = targetLevels[0]!;
	const maxSweepQty = targetLevels.reduce((sum, lvl) => sum + lvl.size, 0);
	const qtyDecimals = getQtyDecimals(markPrice);
	const minQty = Math.pow(10, -qtyDecimals);

	// Sweep between 80% and 250% of level-1 size, capped to top 3 in-band levels.
	const fillMultiplier = randomBetween(0.8, 2.5, rng);
	const rawQty = Math.min(maxSweepQty, topLevel.size * fillMultiplier);
	const roundedQty =
		maxSweepQty <= minQty
			? maxSweepQty
			: Math.min(
					maxSweepQty,
					Math.max(minQty, Number(rawQty.toFixed(qtyDecimals))),
				);
	if (!Number.isFinite(roundedQty) || roundedQty <= 0) {
		return null;
	}

	// Pick limit price from the deepest level needed to fill roundedQty when sending limit ioc.
	let cumulative = 0;
	let sweepPrice = topLevel.price;
	for (const lvl of targetLevels) {
		sweepPrice = lvl.price;
		cumulative += lvl.size;
		if (cumulative >= roundedQty) break;
	}

	const orderType: 'market' | 'limit' = rng() < 0.7 ? 'market' : 'limit';
	const priceDecimals = getPriceDecimals(markPrice);
	const qtyStr =
		maxSweepQty <= minQty
			? formatFixedTrimmed(roundedQty, Math.max(qtyDecimals, 6))
			: formatFixedTrimmed(roundedQty, qtyDecimals);

	return {
		takerSide,
		orderType,
		timeInForce: 'ioc',
		qty: qtyStr,
		...(orderType === 'limit'
			? { price: formatFixedTrimmed(sweepPrice, priceDecimals) }
			: {}),
	};
}

/**
 * Computes required `/onramp` deposit to keep bot balance >= minBalance and seeded at initialBalance.
 */
export function calculateRefillAmount(
	availableBalance: number,
	lockedBalance: number,
	initialBalance: number,
	minBalance: number,
): string | null {
	if (
		!Number.isFinite(availableBalance) ||
		!Number.isFinite(lockedBalance) ||
		availableBalance < 0 ||
		lockedBalance < 0
	) {
		return null;
	}

	const totalBalance = availableBalance + lockedBalance;
	if (totalBalance >= minBalance && availableBalance >= minBalance) {
		return null;
	}

	const deficit = Math.max(
		initialBalance - availableBalance,
		initialBalance - totalBalance,
	);
	if (deficit <= 0) return null;
	return formatFixedTrimmed(Number(deficit.toFixed(2)), 2);
}
