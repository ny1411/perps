import { Money } from '../../utils/money';
import type { Orderbook } from '../order.types';
import { getPositionKey, positions } from '../orderbook';
import { getFeeConfig } from '../fees';
import { resolveEffectiveMarkPrice } from '../pricing/markPrice';
import { getRestingOrderQtyForUser, getSortedPrices } from './bookHelpers';

export type OppositePositionState = {
	qty: Money;
	margin: Money;
	entryPrice: Money;
	side: 'long' | 'short';
};

function getDefaultTakerFeeRate(): Money {
	return getFeeConfig().baseTakerFeeRate;
}

function getMaxAffordableOpenQty(
	availableMargin: Money,
	price: string,
	leverage: string,
	takerFeeRate: Money,
): Money {
	if (!availableMargin.gt(0)) return new Money(0);
	const unitOpenCost = new Money(price)
		.div(leverage)
		.plus(new Money(price).times(takerFeeRate))
		.toDecimalPlaces(20, Money.ROUND_UP);
	return availableMargin
		.div(unitOpenCost)
		.toDecimalPlaces(20, Money.ROUND_DOWN);
}

function getOpenOrderCost(
	price: string,
	qty: Money,
	leverage: string,
	takerFeeRate: Money,
) {
	const margin = new Money(price)
		.times(qty)
		.div(leverage)
		.toDecimalPlaces(20, Money.ROUND_UP);
	const fee = new Money(price)
		.times(qty)
		.times(takerFeeRate)
		.toDecimalPlaces(20, Money.ROUND_UP);
	return { margin, fee, total: margin.plus(fee) };
}

export function getOppositePositionState(
	userId: string | undefined,
	marketId: string,
	side: 'buy' | 'sell',
): OppositePositionState {
	if (!userId) {
		return {
			qty: new Money(0),
			margin: new Money(0),
			entryPrice: new Money(0),
			side: 'long',
		};
	}
	const existingPos = positions.get(getPositionKey(userId, marketId));
	const incomingPosSide = side === 'buy' ? 'long' : 'short';
	if (!existingPos || existingPos.side === incomingPosSide) {
		return {
			qty: new Money(0),
			margin: new Money(0),
			entryPrice: new Money(0),
			side: incomingPosSide === 'long' ? 'short' : 'long',
		};
	}
	return {
		qty: new Money(existingPos.qty),
		margin: new Money(existingPos.margin),
		entryPrice: new Money(existingPos.entryPrice),
		side: existingPos.side,
	};
}

/**
 * Splits a limit order into close vs. open legs against uncommitted opposite exposure
 * and computes any extra margin/fee required beyond limit-price reserves when crossing.
 */
export function getLimitOrderReservePlan(
	orderbook: Orderbook,
	userId: string,
	side: 'buy' | 'sell',
	limitPrice: string,
	qty: string,
	leverage: string,
	maxFeeRate: Money,
	takerFeeRate: Money = getDefaultTakerFeeRate(),
): {
	closeLegQty: Money;
	openLegQty: Money;
	extraMargin: Money;
	extraFee: Money;
} {
	const totalQty = new Money(qty);
	const oppositePos = getOppositePositionState(
		userId,
		orderbook.marketId,
		side,
	);
	const ownBook = side === 'buy' ? orderbook.bids : orderbook.asks;
	const restingClosingQty = getRestingOrderQtyForUser(ownBook, userId);
	const uncommittedCloseQty = Money.max(
		new Money(0),
		oppositePos.qty.minus(restingClosingQty),
	);
	const closeLegQty = Money.min(totalQty, uncommittedCloseQty);
	const openLegQty = totalQty.minus(closeLegQty);

	if (openLegQty.isZero() || (closeLegQty.isZero() && side === 'buy')) {
		return {
			closeLegQty,
			openLegQty,
			extraMargin: new Money(0),
			extraFee: new Money(0),
		};
	}

	const oppositeLevels = side === 'buy' ? orderbook.asks : orderbook.bids;
	const limitPriceMoney = new Money(limitPrice);
	let remainingCloseQty = closeLegQty;
	let remainingPosQty = oppositePos.qty;
	let remainingPosMargin = oppositePos.margin;
	let remainingQty = totalQty;
	let extraMargin = new Money(0);
	let extraFee = new Money(0);

	for (const price of getSortedPrices(oppositeLevels, side)) {
		const candidatePrice = new Money(price);
		const crosses =
			side === 'buy'
				? candidatePrice.lte(limitPriceMoney)
				: candidatePrice.gte(limitPriceMoney);
		if (!crosses) break;

		for (const order of oppositeLevels.get(price)!.openOrders) {
			if (order.userId === userId) continue;
			const orderRemaining = new Money(order.qty).minus(order.filledQty);
			if (!orderRemaining.gt(0)) continue;

			const matchedQty = Money.min(remainingQty, orderRemaining);
			const usedClose = Money.min(matchedQty, remainingCloseQty);
			const usedOpen = matchedQty.minus(usedClose);

			if (usedClose.gt(0)) {
				const isFullClose = usedClose.equals(remainingPosQty);
				const releasedMargin = isFullClose
					? remainingPosMargin
					: remainingPosMargin.times(usedClose).div(remainingPosQty);
				const closePnl = (
					oppositePos.side === 'long'
						? candidatePrice.minus(oppositePos.entryPrice)
						: oppositePos.entryPrice.minus(candidatePrice)
				).times(usedClose);
				const closeFee = candidatePrice
					.times(usedClose)
					.times(takerFeeRate)
					.toDecimalPlaces(20, Money.ROUND_UP);
				const cappedCloseProceeds = Money.max(
					new Money(0),
					releasedMargin.plus(closePnl),
				);
				const closeNet = cappedCloseProceeds.minus(closeFee);
				if (closeNet.lt(0)) {
					extraMargin = extraMargin.plus(closeNet.neg());
				}
				remainingPosMargin = remainingPosMargin.minus(releasedMargin);
				remainingPosQty = remainingPosQty.minus(usedClose);
				remainingCloseQty = remainingCloseQty.minus(usedClose);
			}

			if (usedOpen.gt(0)) {
				if (side === 'sell' && candidatePrice.gt(limitPriceMoney)) {
					extraMargin = extraMargin.plus(
						candidatePrice.minus(limitPriceMoney).times(usedOpen).div(leverage),
					);
				}

				const actualOpenFee = candidatePrice
					.times(usedOpen)
					.times(takerFeeRate)
					.toDecimalPlaces(20, Money.ROUND_UP);
				const reservedOpenFee = limitPriceMoney
					.times(usedOpen)
					.times(maxFeeRate)
					.toDecimalPlaces(20, Money.ROUND_DOWN);
				if (actualOpenFee.gt(reservedOpenFee)) {
					extraFee = extraFee.plus(actualOpenFee.minus(reservedOpenFee));
				}
			}

			remainingQty = remainingQty.minus(matchedQty);
			if (!remainingQty.gt(0)) {
				return {
					closeLegQty,
					openLegQty,
					extraMargin: extraMargin.toDecimalPlaces(20, Money.ROUND_UP),
					extraFee: extraFee.toDecimalPlaces(20, Money.ROUND_UP),
				};
			}
		}
	}

	return {
		closeLegQty,
		openLegQty,
		extraMargin: extraMargin.toDecimalPlaces(20, Money.ROUND_UP),
		extraFee: extraFee.toDecimalPlaces(20, Money.ROUND_UP),
	};
}

export function getMarketPriceBound(
	orderbook: Orderbook,
	side: 'buy' | 'sell',
): Money | null {
	if (!orderbook.isOracleHealthy) return null;
	const markPrice = resolveEffectiveMarkPrice(orderbook);
	if (!markPrice) return null;

	const slippage = new Money('0.025');
	return side === 'buy'
		? markPrice.times(new Money(1).plus(slippage))
		: markPrice.times(new Money(1).minus(slippage));
}

export function computeMarketFillAllocation(
	targetQty: Money,
	makerRemaining: Money,
	oppositePos: OppositePositionState,
	remainingAvailable: Money,
	price: string,
	leverage: string,
	takerFeeRate: Money = getDefaultTakerFeeRate(),
) {
	const usedClose = Money.min(
		targetQty,
		Money.min(makerRemaining, oppositePos.qty),
	);
	let releasedPosMargin = new Money(0);
	let closeNetImpact = new Money(0);

	if (usedClose.gt(0)) {
		const isFullClose = usedClose.equals(oppositePos.qty);
		releasedPosMargin = isFullClose
			? oppositePos.margin
			: oppositePos.margin.times(usedClose).div(oppositePos.qty);
		const closePnl =
			oppositePos.side === 'long'
				? new Money(price).minus(oppositePos.entryPrice).times(usedClose)
				: oppositePos.entryPrice.minus(price).times(usedClose);
		const closeFee = new Money(price)
			.times(usedClose)
			.times(takerFeeRate)
			.toDecimalPlaces(20, Money.ROUND_UP);
		const cappedCloseProceeds = Money.max(
			new Money(0),
			releasedPosMargin.plus(closePnl),
		);
		closeNetImpact = cappedCloseProceeds.minus(closeFee);
	}

	// Deduct closing shortfall/fee before sizing the opening leg; never spend unrealized close profits mid-loop.
	const availableForOpen = remainingAvailable.plus(
		Money.min(new Money(0), closeNetImpact),
	);
	const remainingTargetForOpen = Money.min(targetQty, makerRemaining).minus(
		usedClose,
	);
	const openCap = getMaxAffordableOpenQty(
		availableForOpen,
		price,
		leverage,
		takerFeeRate,
	);
	let usedOpen = Money.min(remainingTargetForOpen, openCap);
	let { margin: fillMargin, total: fillOpenCost } = getOpenOrderCost(
		price,
		usedOpen,
		leverage,
		takerFeeRate,
	);

	if (fillOpenCost.gt(availableForOpen)) {
		usedOpen = new Money(0);
		fillMargin = new Money(0);
		fillOpenCost = new Money(0);
	}

	const fillQty = usedClose.plus(usedOpen);
	if (!fillQty.gt(0)) return null;

	return {
		fillQty,
		usedClose,
		releasedPosMargin,
		fillMargin,
		fillOpenCost,
		nextRemainingAvailable: availableForOpen.minus(fillOpenCost),
	};
}
