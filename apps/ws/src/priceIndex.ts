import type { ExchangeId } from 'commons';
import Decimal from 'decimal.js';

export const PriceDecimal = Decimal.clone({ precision: 40 });
export type PriceDecimal = InstanceType<typeof PriceDecimal>;

export const STALE_FEED_THRESHOLD_MS = 60_000;
const MIN_DEVIATION_FACTOR = new PriceDecimal('0.97');
const MAX_DEVIATION_FACTOR = new PriceDecimal('1.03');

export type FeedObservation = {
	exchange: ExchangeId;
	weight: number;
	lastTradePrice: string | null;
	lastUpdatedAt: number | null;
	wsConnected: boolean;
};

export type PriceIndexResult =
	| {
			ok: true;
			indexPrice: string;
			activeFeeds: ExchangeId[];
	  }
	| {
			ok: false;
			indexPrice: null;
			activeFeeds: [];
	  };

export function isPositiveDecimalString(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		/^\d+(\.\d+)?$/.test(value.trim()) &&
		new PriceDecimal(value.trim()).gt(0)
	);
}

export function computeMedian(values: PriceDecimal[]): PriceDecimal {
	if (values.length === 0) {
		throw new Error('Cannot compute median of empty values');
	}
	const sorted = [...values].sort((a, b) => a.comparedTo(b));
	const mid = Math.floor(sorted.length / 2);
	if (sorted.length % 2 === 1) {
		return sorted[mid]!;
	}
	return sorted[mid - 1]!.plus(sorted[mid]!).div(2);
}

/**
 * Computes weighted spot Price Index across connected, non-stale feeds,
 * clamping any exchange deviating >3% from the median and renormalizing weights.
 */
export function calculatePriceIndex(
	observations: FeedObservation[],
	now = Date.now(),
): PriceIndexResult {
	const active = observations.filter(
		(obs) =>
			obs.wsConnected &&
			obs.weight > 0 &&
			isPositiveDecimalString(obs.lastTradePrice) &&
			obs.lastUpdatedAt !== null &&
			now - obs.lastUpdatedAt <= STALE_FEED_THRESHOLD_MS,
	);

	if (active.length === 0) {
		return { ok: false, indexPrice: null, activeFeeds: [] };
	}

	const rawPrices = active.map(
		(obs) => new PriceDecimal(obs.lastTradePrice!.trim()),
	);
	const median = computeMedian(rawPrices);
	const lowerBound = median.times(MIN_DEVIATION_FACTOR);
	const upperBound = median.times(MAX_DEVIATION_FACTOR);

	const totalActiveWeight = active.reduce(
		(sum, obs) => sum.plus(obs.weight),
		new PriceDecimal(0),
	);

	let weightedSum = new PriceDecimal(0);
	for (let i = 0; i < active.length; i++) {
		const clampedPrice = PriceDecimal.min(
			upperBound,
			PriceDecimal.max(lowerBound, rawPrices[i]!),
		);
		const weightPct = new PriceDecimal(active[i]!.weight).div(totalActiveWeight);
		weightedSum = weightedSum.plus(weightPct.times(clampedPrice));
	}

	return {
		ok: true,
		indexPrice: weightedSum.toFixed(),
		activeFeeds: active.map((obs) => obs.exchange),
	};
}
