import {
	balances,
	fillsByMarket,
	getPositionKey,
	positions,
} from './orderbook';
import { Money } from '../utils/money';
import type { MatchFill, Orderbook, Position } from './order.types';

const makerFees: string = process.env.MAKER_FEE_RATE!;
const takerFees: string = process.env.TAKER_FEE_RATE!;
if (!makerFees || !takerFees) {
	throw new Error('Settlement fees not available');
}

export const makerFeeRate = new Money(makerFees);
export const takerFeeRate = new Money(takerFees);
export const maxFeeRate = Money.max(makerFeeRate, takerFeeRate);

type SettleParticipantInput = {
	userId: string;
	marketId: string;
	symbol: string;
	tradeSide: 'buy' | 'sell';
	price: Money;
	qty: Money;
	leverage: Money;
	reservedOrderMargin: Money;
	reservedOrderFee: Money;
	feeRate: Money;
};

function settleParticipantFills({
	userId,
	marketId,
	symbol,
	tradeSide,
	price,
	qty,
	leverage,
	reservedOrderMargin,
	reservedOrderFee,
	feeRate,
}: SettleParticipantInput): { realizedPnl: Money; fee: Money } {
	const balance = balances.get(userId);
	if (!balance) throw new Error(`Missing balance for ${userId}`);

	const positionKey = getPositionKey(userId, marketId);

	const incomingPositionSide: 'long' | 'short' =
		tradeSide === 'buy' ? 'long' : 'short';

	let remainingQty = qty;
	let remainingReservedMargin = reservedOrderMargin;
	let totalRealizedPnl = new Money(0);

	// reduce an existing opposite-side position first
	const existing = positions.get(positionKey);
	if (existing && existing.side !== incomingPositionSide) {
		const positionQty = new Money(existing.qty);
		const closeQty = Money.min(positionQty, remainingQty);
		const entryPrice = new Money(existing.entryPrice);

		const pnl =
			existing.side === 'long'
				? price.minus(entryPrice).times(closeQty)
				: entryPrice.minus(price).times(closeQty);

		const isFullClose = closeQty.equals(positionQty);

		const releasedPositionMargin = isFullClose
			? new Money(existing.margin)
			: new Money(existing.margin).times(closeQty).div(positionQty);

		const closeMargin = closeQty.equals(remainingQty)
			? remainingReservedMargin
			: remainingReservedMargin.times(closeQty).div(remainingQty);

		balance.locked = new Money(balance.locked)
			.minus(releasedPositionMargin)
			.minus(closeMargin)
			.toFixed();
		balance.available = new Money(balance.available)
			.plus(releasedPositionMargin)
			.plus(closeMargin)
			.plus(pnl)
			.toFixed();

		totalRealizedPnl = totalRealizedPnl.plus(pnl);

		if (isFullClose) {
			positions.delete(positionKey);
		} else {
			existing.qty = positionQty.minus(closeQty).toFixed();
			existing.margin = new Money(existing.margin)
				.minus(releasedPositionMargin)
				.toFixed();
			existing.realizedPnl = new Money(existing.realizedPnl)
				.plus(pnl)
				.toFixed();
		}

		remainingQty = remainingQty.minus(closeQty);
		remainingReservedMargin = remainingReservedMargin.minus(closeMargin);
	}

	// open or increase position for any remaining fill quantity
	if (remainingQty.gt(0)) {
		const requiredPositionMargin = price
			.times(remainingQty)
			.div(leverage)
			.toDecimalPlaces(20, Money.ROUND_DOWN);

		const marginDelta = requiredPositionMargin.minus(remainingReservedMargin);
		balance.locked = new Money(balance.locked).plus(marginDelta).toFixed();
		balance.available = new Money(balance.available)
			.minus(marginDelta)
			.toFixed();

		const sameSidePosition = positions.get(positionKey);
		if (sameSidePosition) {
			const oldQty = new Money(sameSidePosition.qty);
			const newQty = oldQty.plus(remainingQty);

			const weightedEntry = new Money(sameSidePosition.entryPrice)
				.times(oldQty)
				.plus(price.times(remainingQty))
				.div(newQty);

			const newMargin = new Money(sameSidePosition.margin).plus(
				requiredPositionMargin,
			);

			sameSidePosition.qty = newQty.toFixed();
			sameSidePosition.entryPrice = weightedEntry.toFixed();
			sameSidePosition.margin = newMargin.toFixed();
			sameSidePosition.leverage = weightedEntry
				.times(newQty)
				.div(newMargin)
				.toFixed();
		} else {
			const newPosition: Position = {
				userId,
				marketId,
				symbol,
				side: incomingPositionSide,
				qty: remainingQty.toFixed(),
				entryPrice: price.toFixed(),
				margin: requiredPositionMargin.toFixed(),
				leverage: leverage.toFixed(),
				realizedPnl: '0',
				cumulativeFunding: '0',
			};

			positions.set(positionKey, newPosition);
		}
	}

	// release pre-reserved order fee from locked and charge actual fee
	const fee = price
		.times(qty)
		.times(feeRate)
		.toDecimalPlaces(20, Money.ROUND_DOWN);
	balance.locked = new Money(balance.locked).minus(reservedOrderFee).toFixed();
	balance.available = new Money(balance.available)
		.plus(reservedOrderFee)
		.minus(fee)
		.toFixed();
	return { realizedPnl: totalRealizedPnl, fee };
}

export function settleFills(orderbook: Orderbook, fills: MatchFill[]) {
	if (fills.length === 0)
		return { balanceUpdates: {} as Record<string, string> };

	const touchedUsers = new Set<string>();
	const marketFills = fillsByMarket.get(orderbook.marketId) ?? [];

	for (const fill of fills) {
		const price = new Money(fill.price);
		const qty = new Money(fill.qty);
		const makerSide: 'buy' | 'sell' = fill.takerSide === 'buy' ? 'sell' : 'buy';

		const makerResult = settleParticipantFills({
			userId: fill.makerId,
			marketId: fill.marketId,
			symbol: fill.symbol,
			tradeSide: makerSide,
			price: price,
			qty: qty,
			leverage: new Money(fill.makerLeverage),
			reservedOrderMargin: new Money(fill.makerReservedMargin),
			reservedOrderFee: new Money(fill.makerReservedFee ?? '0'),
			feeRate: makerFeeRate,
		});
		const takerResult = settleParticipantFills({
			userId: fill.takerId,
			marketId: fill.marketId,
			symbol: fill.symbol,
			tradeSide: fill.takerSide,
			price: price,
			qty: qty,
			leverage: new Money(fill.takerLeverage),
			reservedOrderMargin: new Money(fill.takerReservedMargin),
			reservedOrderFee: new Money(fill.takerReservedFee ?? '0'),
			feeRate: takerFeeRate,
		});

		fill.makerFee = makerResult.fee.toFixed();
		fill.takerFee = takerResult.fee.toFixed();

		fill.makerRealizedPnl = makerResult.realizedPnl.toFixed();
		fill.takerRealizedPnl = takerResult.realizedPnl.toFixed();

		marketFills?.push(fill);
		touchedUsers.add(fill.makerId);
		touchedUsers.add(fill.takerId);
	}

	if (marketFills.length > 1000) {
		marketFills.splice(0, marketFills.length - 1000);
	}
	fillsByMarket.set(orderbook.marketId, marketFills);

	const balanceUpdates: Record<string, string> = {};
	for (const userId of touchedUsers) {
		const b = balances.get(userId)!;
		balanceUpdates[userId] = new Money(b?.available).plus(b?.locked).toFixed();
	}

	return { balanceUpdates };
}
