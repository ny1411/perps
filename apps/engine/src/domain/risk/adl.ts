import type { AdlMatchRecord } from 'commons';
import { Money } from '../../utils/money';
import type { Orderbook, Position } from '../order.types';
import {
	INSURANCE_FUND_USER_ID,
	balances,
	getPositionKey,
	positions,
} from '../orderbook';
import { DEFAULT_MAX_LEVERAGE } from '../pricing/funding';
import { recordAdlOffset } from './insuranceFund';

export type AdlRankedCandidate = {
	position: Position;
	qty: Money;
	positionNotional: Money;
	unrealizedProfit: Money;
	pnlPercent: Money;
	effectiveLeverage: Money;
	adlRanking: Money;
};

/**
 * Computes Binance-style ADL priority metrics for an isolated position:
 * - PnL% = UnrealizedProfit / |PositionNotional|
 * - EffectiveLeverage = min(maxLeverage, |PositionNotional| / (position.margin + UnrealizedProfit))
 *   (clamped to maxLeverage when equity <= 0; no lower-bound clamp)
 * - ADL Ranking = PnL% * EffectiveLeverage (when PnL >= 0) or PnL% / EffectiveLeverage (when PnL < 0)
 */
export function calculateBinanceAdlMetrics(
	position: Position,
	markPrice: Money,
	maxLeverage: number = DEFAULT_MAX_LEVERAGE,
): AdlRankedCandidate | null {
	const qty = new Money(position.qty);
	if (!qty.gt(0) || !markPrice.gt(0)) return null;

	const positionNotional = qty.times(markPrice);
	const entryPrice = new Money(position.entryPrice);
	const unrealizedProfit = (
		position.side === 'long'
			? markPrice.minus(entryPrice)
			: entryPrice.minus(markPrice)
	).times(qty);

	const pnlPercent = unrealizedProfit.div(positionNotional);
	const walletBalance = new Money(position.margin);
	const equity = walletBalance.plus(unrealizedProfit);
	const maxLevMoney = new Money(maxLeverage);

	const effectiveLeverage = equity.lte(0)
		? maxLevMoney
		: Money.min(maxLevMoney, positionNotional.div(equity));

	const adlRanking = unrealizedProfit.gte(0)
		? pnlPercent.times(effectiveLeverage)
		: pnlPercent.div(effectiveLeverage);

	return {
		position,
		qty,
		positionNotional,
		unrealizedProfit,
		pnlPercent,
		effectiveLeverage,
		adlRanking,
	};
}

export function rankAdlCandidates(
	orderbook: Orderbook,
	targetSide: 'long' | 'short',
	markPrice: Money,
	excludedUserId?: string,
): AdlRankedCandidate[] {
	const maxLeverage = DEFAULT_MAX_LEVERAGE;
	const candidates: AdlRankedCandidate[] = [];

	for (const position of positions.values()) {
		if (position.marketId !== orderbook.marketId) continue;
		if (position.userId === INSURANCE_FUND_USER_ID) continue;
		if (excludedUserId && position.userId === excludedUserId) continue;
		if (position.side !== targetSide) continue;

		const metrics = calculateBinanceAdlMetrics(
			position,
			markPrice,
			maxLeverage,
		);
		if (metrics) {
			candidates.push(metrics);
		}
	}

	candidates.sort((a, b) => {
		const rankCmp = b.adlRanking.comparedTo(a.adlRanking);
		if (rankCmp !== 0) return rankCmp;
		const notionalCmp = b.positionNotional.comparedTo(a.positionNotional);
		if (notionalCmp !== 0) return notionalCmp;
		return a.position.userId.localeCompare(b.position.userId);
	});

	return candidates;
}

export function executeAdlDeleverage(params: {
	orderbook: Orderbook;
	bankruptSide: 'long' | 'short';
	bankruptUserId: string;
	qtyToClose: Money;
	executionPrice: Money;
	markPrice: Money;
}): {
	adledQty: Money;
	remainingQty: Money;
	matches: AdlMatchRecord[];
	touchedUsers: Set<string>;
	totalAdlOffset: Money;
} {
	const {
		orderbook,
		bankruptSide,
		bankruptUserId,
		qtyToClose,
		executionPrice,
		markPrice,
	} = params;

	const targetSide: 'long' | 'short' =
		bankruptSide === 'long' ? 'short' : 'long';
	const candidates = rankAdlCandidates(
		orderbook,
		targetSide,
		markPrice,
		bankruptUserId,
	);

	let remainingQty = qtyToClose;
	let adledQty = new Money(0);
	let totalAdlOffset = new Money(0);
	const matches: AdlMatchRecord[] = [];
	const touchedUsers = new Set<string>();

	for (const cand of candidates) {
		if (!remainingQty.gt(0)) break;

		const candKey = getPositionKey(cand.position.userId, orderbook.marketId);
		const liveCand = positions.get(candKey);
		if (!liveCand) continue;

		const candQty = new Money(liveCand.qty);
		if (!candQty.gt(0)) continue;

		const candBalance = balances.get(liveCand.userId);
		if (!candBalance) continue;

		const fillQty = Money.min(remainingQty, candQty);
		const isFullClose = fillQty.equals(candQty);
		const candMargin = new Money(liveCand.margin);
		const releasedMargin = isFullClose
			? candMargin
			: candMargin.times(fillQty).div(candQty);

		const candEntry = new Money(liveCand.entryPrice);
		const realizedPnl = (
			liveCand.side === 'long'
				? executionPrice.minus(candEntry)
				: candEntry.minus(executionPrice)
		).times(fillQty);

		// Isolated margin cap: counterparty never pays beyond releasedMargin
		const proceedsToAvailable = Money.max(
			new Money(0),
			releasedMargin.plus(realizedPnl),
		);

		candBalance.locked = new Money(candBalance.locked)
			.minus(releasedMargin)
			.toFixed();
		candBalance.available = new Money(candBalance.available)
			.plus(proceedsToAvailable)
			.toFixed();

		if (isFullClose) {
			positions.delete(candKey);
		} else {
			liveCand.qty = candQty.minus(fillQty).toFixed();
			liveCand.margin = candMargin.minus(releasedMargin).toFixed();
			liveCand.realizedPnl = new Money(liveCand.realizedPnl)
				.plus(realizedPnl)
				.toFixed();
		}

		const markGap = (
			bankruptSide === 'long'
				? executionPrice.minus(markPrice)
				: markPrice.minus(executionPrice)
		).times(fillQty);
		if (markGap.gt(0)) {
			totalAdlOffset = totalAdlOffset.plus(markGap);
		}

		adledQty = adledQty.plus(fillQty);
		remainingQty = remainingQty.minus(fillQty);
		touchedUsers.add(liveCand.userId);

		matches.push({
			userId: liveCand.userId,
			side: liveCand.side,
			qty: fillQty.toFixed(),
			price: executionPrice.toFixed(),
			pnlPercent: cand.pnlPercent.toFixed(),
			effectiveLeverage: cand.effectiveLeverage.toFixed(),
			adlRanking: cand.adlRanking.toFixed(),
			realizedPnl: realizedPnl.toFixed(),
		});
	}

	if (adledQty.gt(0)) {
		recordAdlOffset(totalAdlOffset);
	}

	return {
		adledQty,
		remainingQty,
		matches,
		touchedUsers,
		totalAdlOffset,
	};
}
