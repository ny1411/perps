import { Money } from '../../utils/money';
import { getFeeConfig } from '../fees';
import { getSortedPrices } from '../matching/bookHelpers';
import type { Bid, Orderbook, Position } from '../order.types';
import { INSURANCE_FUND_USER_ID, balances, positions } from '../orderbook';
import {
	requestInsuranceFundCoverage,
	requestPositionLiquidation,
} from '../risk/fundingHooks';
import {
	creditBankruptcySurplusToInsuranceFund,
	debitBadDebtFromInsuranceFund,
} from '../risk/insuranceFund';

export const DEFAULT_MAX_LEVERAGE = 50;
export const DEFAULT_IMPACT_MARGIN_NOTIONAL = '2000';
export const EIGHT_HOUR_INTEREST_RATE = new Money('0.0001'); // 0.01% per 8h (0.03% daily)
export const PREMIUM_CLAMP_BOUND = new Money('0.0005'); // ±0.05%
export const FINAL_FUNDING_FLOOR = new Money('-0.0075'); // -0.75%
export const FINAL_FUNDING_CAP = new Money('0.0075'); // +0.75%
export const EIGHT_HOUR_DIVISOR = 8;

export type FundingSettlementResult = {
	marketId: string;
	fundingRate: string;
	markPrice: string;
	timestampMs: number;
	totalPaid: string;
	totalShortfall: string;
	insuranceCovered: string;
	fundingFee: string;
	totalCredited: string;
	settledPositions: number;
};

export function clampMoney(value: Money, min: Money, max: Money): Money {
	return Money.min(max, Money.max(min, value));
}

/**
 * Walks one side of the orderbook up to targetNotional and computes the VWAP
 * (total value consumed / total qty consumed). Falls back to fallbackPrice when
 * the side is empty or cumulative depth notional is strictly below targetNotional.
 */
export function calculateImpactPrice(
	levels: Map<string, Bid>,
	takerSide: 'buy' | 'sell',
	targetNotional: Money,
	fallbackPrice: Money,
): Money {
	if (!targetNotional.gt(0) || levels.size === 0) {
		return fallbackPrice;
	}

	let remainingNotional = targetNotional;
	let totalValue = new Money(0);
	let totalQty = new Money(0);

	for (const priceStr of getSortedPrices(levels, takerSide)) {
		const level = levels.get(priceStr);
		if (!level) continue;

		const levelPrice = new Money(priceStr);
		const levelQty = new Money(level.availableQty);
		if (!levelPrice.gt(0) || !levelQty.gt(0)) continue;

		const levelNotional = levelPrice.times(levelQty);
		if (levelNotional.gte(remainingNotional)) {
			const consumedQty = remainingNotional.div(levelPrice);
			totalValue = totalValue.plus(remainingNotional);
			totalQty = totalQty.plus(consumedQty);
			remainingNotional = new Money(0);
			break;
		}

		totalValue = totalValue.plus(levelNotional);
		totalQty = totalQty.plus(levelQty);
		remainingNotional = remainingNotional.minus(levelNotional);
	}

	if (remainingNotional.gt(0) || !totalQty.gt(0)) {
		return fallbackPrice;
	}

	return totalValue.div(totalQty);
}

export function calculateImpactPrices(
	orderbook: Orderbook,
	spotIndexPrice: Money,
): { impactBidPrice: Money; impactAskPrice: Money } {
	const rawImn = orderbook.impactMarginNotional?.trim();
	const targetNotional =
		rawImn && /^\d+(\.\d+)?$/.test(rawImn) && new Money(rawImn).gt(0)
			? new Money(rawImn)
			: new Money(DEFAULT_IMPACT_MARGIN_NOTIONAL);

	return {
		impactBidPrice: calculateImpactPrice(
			orderbook.bids,
			'sell',
			targetNotional,
			spotIndexPrice,
		),
		impactAskPrice: calculateImpactPrice(
			orderbook.asks,
			'buy',
			targetNotional,
			spotIndexPrice,
		),
	};
}

/**
 * Computes instantaneous Premium Index as a dimensionless ratio against spotIndexPrice:
 * (max(0, impactBid - indexPrice) - max(0, indexPrice - impactAsk)) / indexPrice
 */
export function calculatePremiumIndex(
	spotIndexPrice: Money,
	impactBidPrice: Money,
	impactAskPrice: Money,
): Money {
	if (!spotIndexPrice.gt(0)) return new Money(0);
	const bidExcess = Money.max(
		new Money(0),
		impactBidPrice.minus(spotIndexPrice),
	);
	const askShortfall = Money.max(
		new Money(0),
		spotIndexPrice.minus(impactAskPrice),
	);
	return bidExcess.minus(askShortfall).div(spotIndexPrice);
}

export function recordPremiumObservation(
	orderbook: Orderbook,
	premiumIndex: Money,
): void {
	const nextCount = (orderbook.premiumSampleCount ?? 0) + 1;
	orderbook.premiumSampleCount = nextCount;
	orderbook.premiumIndexSum = new Money(orderbook.premiumIndexSum ?? '0')
		.plus(premiumIndex)
		.toFixed();
	orderbook.premiumWeightedSum = new Money(orderbook.premiumWeightedSum ?? '0')
		.plus(premiumIndex.times(nextCount))
		.toFixed();
}

export function resetPremiumAccumulator(orderbook: Orderbook): void {
	orderbook.premiumSampleCount = 0;
	orderbook.premiumIndexSum = '0';
	orderbook.premiumWeightedSum = '0';
}

export function resolveAveragePremiumIndex(
	orderbook: Orderbook,
	fundingPeriodHours: number,
): Money {
	const count = orderbook.premiumSampleCount ?? 0;
	if (count <= 0) return new Money(0);

	// 1h intervals use equal-weight arithmetic averaging; longer (e.g. 8h) windows use linear time weights.
	if (fundingPeriodHours === 1) {
		return new Money(orderbook.premiumIndexSum ?? '0').div(count);
	}

	const weightTotal = (count * (count + 1)) / 2;
	return new Money(orderbook.premiumWeightedSum ?? '0').div(weightTotal);
}

/**
 * Applies the 8h dampened interest + premium formula, clamps to ±0.75% (±0.0075)
 * before dividing by 8 for 1-hour settlements.
 */
export function computeFundingRateFromAvgPremium(
	avgPremiumIndex: Money,
	fundingPeriodHours: number,
): Money {
	const baseRate8h = avgPremiumIndex.plus(
		clampMoney(
			EIGHT_HOUR_INTEREST_RATE.minus(avgPremiumIndex),
			PREMIUM_CLAMP_BOUND.neg(),
			PREMIUM_CLAMP_BOUND,
		),
	);
	const clampedRate8h = clampMoney(
		baseRate8h,
		FINAL_FUNDING_FLOOR,
		FINAL_FUNDING_CAP,
	);

	return fundingPeriodHours === 1
		? clampedRate8h.div(EIGHT_HOUR_DIVISOR)
		: clampedRate8h;
}

export function computePeriodFundingRate(
	orderbook: Orderbook,
	fundingPeriodHours: number,
): Money {
	const avgPremium = resolveAveragePremiumIndex(orderbook, fundingPeriodHours);
	return computeFundingRateFromAvgPremium(avgPremium, fundingPeriodHours);
}

/**
 * Settles hourly funding across all open positions in a market:
 * - Funding Amount = (markPrice * qty) * fundingRate
 * - Positive fundingRate: longs pay shorts; negative fundingRate: shorts pay longs
 * - Payer debit waterfall: balance.available first, then position.margin (balance.locked),
 *   raising effective position.leverage; calls liquidation/insurance hooks on exhaustion/shortfall.
 */
export function settleMarketFunding(
	orderbook: Orderbook,
	fundingRate: Money,
	markPrice: Money,
	timestampMs: number,
	options?: { isReplay?: boolean },
): FundingSettlementResult {
	const marketPositions: Position[] = [];
	for (const position of positions.values()) {
		if (
			position.marketId === orderbook.marketId &&
			new Money(position.qty).gt(0)
		) {
			marketPositions.push(position);
		}
	}

	if (
		marketPositions.length === 0 ||
		fundingRate.isZero() ||
		!markPrice.gt(0)
	) {
		orderbook.lastFundingSettledAt = timestampMs;
		return {
			marketId: orderbook.marketId,
			fundingRate: fundingRate.toFixed(),
			markPrice: markPrice.toFixed(),
			timestampMs,
			totalPaid: '0',
			totalShortfall: '0',
			insuranceCovered: '0',
			fundingFee: '0',
			totalCredited: '0',
			settledPositions: marketPositions.length,
		};
	}

	const payers: Array<{ position: Position; owed: Money }> = [];
	const receivers: Array<{ position: Position; receivable: Money }> = [];

	for (const position of marketPositions) {
		const nominalValue = markPrice.times(position.qty);
		const rawFunding = nominalValue.times(fundingRate);
		const signedCashflow =
			position.side === 'long' ? rawFunding.neg() : rawFunding;

		if (signedCashflow.lt(0)) {
			payers.push({ position, owed: signedCashflow.neg() });
		} else if (signedCashflow.gt(0)) {
			receivers.push({ position, receivable: signedCashflow });
		}
	}

	let totalCollected = new Money(0);
	let totalShortfall = new Money(0);
	let totalInsuranceCovered = new Money(0);

	for (const { position, owed } of payers) {
		if (position.userId === INSURANCE_FUND_USER_ID) {
			const currentPosMargin = new Money(position.margin);
			const fromMargin = Money.min(currentPosMargin, owed);
			let remainingOwed = owed.minus(fromMargin);
			if (fromMargin.gt(0)) {
				const newPosMargin = currentPosMargin.minus(fromMargin);
				position.margin = newPosMargin.toFixed();
				if (newPosMargin.gt(0)) {
					position.leverage = new Money(position.entryPrice)
						.times(position.qty)
						.div(newPosMargin)
						.toFixed();
				}
			}
			let fromInsurance = new Money(0);
			if (remainingOwed.gt(0)) {
				const debit = debitBadDebtFromInsuranceFund(remainingOwed);
				fromInsurance = debit.coveredAmount;
				remainingOwed = debit.uncoveredAmount;
				if (remainingOwed.gt(0)) {
					totalShortfall = totalShortfall.plus(remainingOwed);
				}
			}
			const actualPaid = fromMargin.plus(fromInsurance);
			totalCollected = totalCollected.plus(actualPaid);
			position.cumulativeFunding = new Money(position.cumulativeFunding ?? '0')
				.minus(actualPaid)
				.toFixed();
			continue;
		}

		const balance = balances.get(position.userId);
		if (!balance) {
			totalShortfall = totalShortfall.plus(owed);
			requestPositionLiquidation({
				orderbook,
				position,
				markPrice,
				shortfall: owed,
				remainingMargin: new Money(position.margin),
				reason: 'funding_shortfall',
				timestampMs,
				isReplay: options?.isReplay,
			});
			const coverage = requestInsuranceFundCoverage({
				marketId: orderbook.marketId,
				symbol: orderbook.symbol,
				userId: position.userId,
				shortfall: owed,
				timestampMs,
				isReplay: options?.isReplay,
			});
			totalInsuranceCovered = totalInsuranceCovered.plus(
				coverage.coveredAmount,
			);
			continue;
		}

		// Isolated margin only: funding obligations debit position.margin only (never balance.available).
		const currentPosMargin = new Money(position.margin);
		const fromMargin = Money.min(currentPosMargin, owed);
		const remainingOwed = owed.minus(fromMargin);

		if (fromMargin.gt(0)) {
			const newPosMargin = currentPosMargin.minus(fromMargin);
			position.margin = newPosMargin.toFixed();

			const locked = new Money(balance.locked);
			const lockedDeduction = Money.min(locked, fromMargin);
			balance.locked = locked.minus(lockedDeduction).toFixed();

			if (newPosMargin.gt(0)) {
				position.leverage = new Money(position.entryPrice)
					.times(position.qty)
					.div(newPosMargin)
					.toFixed();
			}
		}

		totalCollected = totalCollected.plus(fromMargin);
		position.cumulativeFunding = new Money(position.cumulativeFunding ?? '0')
			.minus(fromMargin)
			.toFixed();

		const newPosMargin = new Money(position.margin);
		if (remainingOwed.gt(0) || newPosMargin.isZero()) {
			requestPositionLiquidation({
				orderbook,
				position,
				markPrice,
				shortfall: remainingOwed,
				remainingMargin: newPosMargin,
				reason: remainingOwed.gt(0)
					? 'funding_shortfall'
					: 'margin_exhausted',
				timestampMs,
				isReplay: options?.isReplay,
			});

			if (remainingOwed.gt(0)) {
				totalShortfall = totalShortfall.plus(remainingOwed);
				const coverage = requestInsuranceFundCoverage({
					marketId: orderbook.marketId,
					symbol: orderbook.symbol,
					userId: position.userId,
					shortfall: remainingOwed,
					timestampMs,
					isReplay: options?.isReplay,
				});
				totalInsuranceCovered = totalInsuranceCovered.plus(
					coverage.coveredAmount,
				);
			}
		}
	}

	const totalReceivable = receivers.reduce(
		(acc, item) => acc.plus(item.receivable),
		new Money(0),
	);
	const fundingFeeRate = getFeeConfig().fundingFeeRate;
	// Standard P2P funding settlement: fundingFeeRate is 0% (no fee cut deducted from funding transfers).
	const fundingFee = fundingFeeRate.gt(0)
		? totalCollected.times(fundingFeeRate).toDecimalPlaces(20, Money.ROUND_DOWN)
		: new Money(0);
	const availablePool = totalCollected
		.minus(fundingFee)
		.plus(totalInsuranceCovered);
	const scaleReceivers =
		(totalShortfall.gt(0) || fundingFee.gt(0)) &&
		totalReceivable.gt(0) &&
		availablePool.lt(totalReceivable);

	let totalCredited = new Money(0);
	for (const { position, receivable } of receivers) {
		const credit = scaleReceivers
			? receivable
					.times(availablePool)
					.div(totalReceivable)
					.toDecimalPlaces(20, Money.ROUND_DOWN)
			: receivable;

		if (position.userId === INSURANCE_FUND_USER_ID) {
			if (credit.gt(0)) {
				creditBankruptcySurplusToInsuranceFund(credit);
				position.cumulativeFunding = new Money(
					position.cumulativeFunding ?? '0',
				)
					.plus(credit)
					.toFixed();
				totalCredited = totalCredited.plus(credit);
			}
			continue;
		}

		const balance = balances.get(position.userId);
		if (!balance) continue;

		if (credit.gt(0)) {
			balance.available = new Money(balance.available).plus(credit).toFixed();
			position.cumulativeFunding = new Money(position.cumulativeFunding ?? '0')
				.plus(credit)
				.toFixed();
			totalCredited = totalCredited.plus(credit);
		}
	}

	orderbook.lastFundingSettledAt = timestampMs;

	return {
		marketId: orderbook.marketId,
		fundingRate: fundingRate.toFixed(),
		markPrice: markPrice.toFixed(),
		timestampMs,
		totalPaid: totalCollected.toFixed(),
		totalShortfall: totalShortfall.toFixed(),
		insuranceCovered: totalInsuranceCovered.toFixed(),
		fundingFee: fundingFee.toFixed(),
		totalCredited: totalCredited.toFixed(),
		settledPositions: marketPositions.length,
	};
}
