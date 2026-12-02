import { Money } from '../../utils/money';
import type { Orderbook } from '../order.types';
import { orderbooks } from '../orderbook';
import {
	getSortedPrices,
	isPositiveDecimalString,
} from '../matching/bookHelpers';
import {
	calculateImpactPrices,
	calculatePremiumIndex,
	computePeriodFundingRate,
	recordPremiumObservation,
	resetPremiumAccumulator,
	settleMarketFunding,
	type FundingSettlementResult,
} from './funding';

export const ORACLE_STALE_MS = 60_000;
export const BIAS_WINDOW_SIZE = 30;
export const DEFAULT_FUNDING_PERIOD_HOURS = 1;
const MS_PER_HOUR = 3_600_000;

function isValidDecimalString(value: unknown): value is string {
	return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim());
}

export function medianOfThree(a: Money, b: Money, c: Money): Money {
	const sorted = [a, b, c].sort((x, y) => x.comparedTo(y));
	return sorted[1]!;
}

/**
 * Resolves the authoritative mark price for margin bounds and valuation,
 * falling back to indexPrice when markPrice is still null.
 */
export function resolveEffectiveMarkPrice(orderbook: Orderbook): Money | null {
	if (isPositiveDecimalString(orderbook.markPrice?.trim())) {
		return new Money(orderbook.markPrice!.trim());
	}
	if (
		orderbook.markPrice === null &&
		isPositiveDecimalString(orderbook.indexPrice?.trim())
	) {
		return new Money(orderbook.indexPrice!.trim());
	}
	return null;
}

/**
 * Applies a 1-second Price Index update to an orderbook and recalculates:
 * - Price 1 = PI * (1 + FR * (timeUntilNextFundingHours / fundingPeriodHours))
 * - Price 2 = PI + sum(30s bias samples) / 30   (or PI when bid1 or ask1 is missing)
 * - Contract Price = lastTradedPrice > 0 ? lastTradedPrice : PI
 * - Mark Price = median(Price 1, Price 2, Contract Price)
 */
export function applyMarketIndexUpdate(
	orderbook: Orderbook,
	rawIndexPrice: string,
	updatedAtIso: string,
	options?: {
		fundingRate?: string;
		isReplay?: boolean;
		nowMs?: number;
	},
): {
	priceIndex: Money;
	price1: Money;
	price2: Money;
	contractPrice: Money;
	markPrice: Money;
	fundingRate: string;
	fundingSettled: FundingSettlementResult | null;
	fundingSkipped: boolean;
} {
	const priceIndex = new Money(rawIndexPrice.trim());
	const parsedTimestamp = Date.parse(updatedAtIso);
	const tickMs = Number.isFinite(parsedTimestamp)
		? parsedTimestamp
		: (options?.nowMs ?? Date.now());

	const hasExplicitFundingRate = isValidDecimalString(options?.fundingRate);
	if (hasExplicitFundingRate) {
		orderbook.fundingRate = options!.fundingRate!.trim();
	}

	const fundingPeriodHours =
		orderbook.fundingPeriodHours > 0
			? orderbook.fundingPeriodHours
			: DEFAULT_FUNDING_PERIOD_HOURS;
	const fundingPeriodMs = fundingPeriodHours * MS_PER_HOUR;
	const currentPeriodIndex = Math.floor(tickMs / fundingPeriodMs);
	const nextFundingTimeMs = (currentPeriodIndex + 1) * fundingPeriodMs;

	const prevUpdatedAt = orderbook.lastIndexUpdatedAt;
	const prevPeriodIndex =
		orderbook.lastFundingPeriodIndex ??
		(prevUpdatedAt !== null ? Math.floor(prevUpdatedAt / fundingPeriodMs) : null);

	let shouldSettleBoundary = false;
	let fundingSkipped = false;

	if (prevPeriodIndex !== null && currentPeriodIndex > prevPeriodIndex) {
		const gapMs =
			prevUpdatedAt !== null ? tickMs - prevUpdatedAt : Number.POSITIVE_INFINITY;
		const crossedSingleBoundary = currentPeriodIndex === prevPeriodIndex + 1;
		const isWithinGapLimit =
			crossedSingleBoundary && gapMs >= 0 && gapMs <= ORACLE_STALE_MS;

		if (isWithinGapLimit) {
			if (!hasExplicitFundingRate) {
				orderbook.fundingRate = computePeriodFundingRate(
					orderbook,
					fundingPeriodHours,
				).toFixed();
			}
			shouldSettleBoundary = true;
		} else {
			fundingSkipped = true;
		}

		resetPremiumAccumulator(orderbook);
	}

	const fundingRate = new Money(orderbook.fundingRate || '0');
	const elapsedInPeriod = ((tickMs % fundingPeriodMs) + fundingPeriodMs) % fundingPeriodMs;
	const remainingMs =
		elapsedInPeriod === 0 ? 0 : fundingPeriodMs - elapsedInPeriod;
	const timeUntilNextFundingHours = new Money(remainingMs).div(MS_PER_HOUR);

	const price1 = priceIndex.times(
		new Money(1).plus(
			fundingRate
				.times(timeUntilNextFundingHours)
				.div(fundingPeriodHours),
		),
	);

	const bestAskStr = getSortedPrices(orderbook.asks, 'buy')[0];
	const bestBidStr = getSortedPrices(orderbook.bids, 'sell')[0];
	const biasSamples = (orderbook.biasSamples ??= []);

	let price2: Money;
	if (
		isPositiveDecimalString(bestBidStr) &&
		isPositiveDecimalString(bestAskStr)
	) {
		const midPrice = new Money(bestBidStr).plus(bestAskStr).div(2);
		const bias = midPrice.minus(priceIndex);
		biasSamples.push(bias.toFixed());
		if (biasSamples.length > BIAS_WINDOW_SIZE) {
			biasSamples.splice(0, biasSamples.length - BIAS_WINDOW_SIZE);
		}
		const biasSum = biasSamples.reduce(
			(acc, entry) => acc.plus(entry),
			new Money(0),
		);
		const movingAverageBias = biasSum.div(BIAS_WINDOW_SIZE);
		price2 = priceIndex.plus(movingAverageBias);
	} else {
		// Decay stale basis over the 30s window while top-of-book is one-sided/empty.
		biasSamples.push('0');
		if (biasSamples.length > BIAS_WINDOW_SIZE) {
			biasSamples.splice(0, biasSamples.length - BIAS_WINDOW_SIZE);
		}
		price2 = priceIndex;
	}

	const contractPrice =
		orderbook.lastTradedPrice > 0
			? new Money(orderbook.lastTradedPrice)
			: priceIndex;

	let markPrice = medianOfThree(price1, price2, contractPrice);
	if (!markPrice.gt(0)) {
		markPrice = priceIndex;
	}

	orderbook.indexPrice = priceIndex.toFixed();
	orderbook.markPrice = markPrice.toFixed();
	orderbook.isOracleHealthy = true;

	if (prevUpdatedAt === null || tickMs >= prevUpdatedAt) {
		orderbook.lastIndexUpdatedAt = tickMs;
		orderbook.lastFundingPeriodIndex = currentPeriodIndex;
		orderbook.nextFundingTimeMs = nextFundingTimeMs;

		const { impactBidPrice, impactAskPrice } = calculateImpactPrices(
			orderbook,
			priceIndex,
		);
		const premiumIndex = calculatePremiumIndex(
			priceIndex,
			impactBidPrice,
			impactAskPrice,
		);
		recordPremiumObservation(orderbook, premiumIndex);
	}

	if (options?.isReplay !== true) {
		orderbook.lastLiveReceiptMs = options?.nowMs ?? Date.now();
	}

	const fundingSettled = shouldSettleBoundary
		? settleMarketFunding(orderbook, fundingRate, markPrice, tickMs, {
				isReplay: options?.isReplay,
			})
		: null;

	return {
		priceIndex,
		price1,
		price2,
		contractPrice,
		markPrice,
		fundingRate: orderbook.fundingRate,
		fundingSettled,
		fundingSkipped,
	};
}

/**
 * Global engine freeze check: if ANY initialized market lacks an active, fresh feed,
 * freeze new order execution across all markets to protect against bad bounds/liquidations.
 */
export function getEngineFreezeReason(options?: {
	isReplay?: boolean;
	nowMs?: number;
}): string | null {
	if (orderbooks.length === 0) return null;
	const nowMs = options?.nowMs ?? Date.now();
	const isReplay = options?.isReplay === true;

	for (const book of orderbooks) {
		if (
			!book.isOracleHealthy ||
			!isPositiveDecimalString(book.indexPrice) ||
			!resolveEffectiveMarkPrice(book)
		) {
			return `Engine frozen: market ${book.symbol} has no active external price feed`;
		}

		if (!isReplay) {
			const referenceMs = book.lastLiveReceiptMs ?? book.lastIndexUpdatedAt;
			if (referenceMs !== null && nowMs - referenceMs > ORACLE_STALE_MS) {
				return `Engine frozen: market ${book.symbol} external price feed is stale (>60s)`;
			}
		}
	}

	return null;
}
