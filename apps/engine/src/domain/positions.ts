import type { EnginePosition } from 'commons';
import { Money } from '../utils/money';
import type { Orderbook, Position } from './order.types';
import { INSURANCE_FUND_USER_ID, orderbooks, positions } from './orderbook';

function buildOrderbooksByMarket(): Map<string, Orderbook> {
	const map = new Map<string, Orderbook>();
	for (const book of orderbooks) {
		map.set(book.marketId, book);
	}
	return map;
}

function toEnginePosition(
	position: Position,
	booksByMarket: Map<string, Orderbook>,
): EnginePosition {
	const book = booksByMarket.get(position.marketId);
	const rawMark = book?.markPrice?.trim();
	const rawIndex = book?.indexPrice?.trim();
	const markPrice =
		rawMark && /^\d+(\.\d+)?$/.test(rawMark) && new Money(rawMark).gt(0)
			? rawMark
			: book?.markPrice === null &&
				  rawIndex &&
				  /^\d+(\.\d+)?$/.test(rawIndex) &&
				  new Money(rawIndex).gt(0)
				? rawIndex
				: book && book.lastTradedPrice > 0
					? String(book.lastTradedPrice)
					: null;

	let unrealizedPnl = '0';
	if (markPrice !== null) {
		const mark = new Money(markPrice);
		const entry = new Money(position.entryPrice);
		const qty = new Money(position.qty);
		unrealizedPnl = (
			position.side === 'long' ? mark.minus(entry) : entry.minus(mark)
		)
			.times(qty)
			.toFixed();
	}

	return {
		...position,
		cumulativeFunding: position.cumulativeFunding ?? '0',
		markPrice,
		unrealizedPnl,
	};
}

// group open positions by userId, enrich with current markPrice and unrealizedPnl
export function getOpenPositionsByUser(): Map<string, EnginePosition[]> {
	const booksByMarket = buildOrderbooksByMarket();
	const byUser = new Map<string, EnginePosition[]>();

	for (const position of positions.values()) {
		if (position.userId === INSURANCE_FUND_USER_ID) continue;
		const view = toEnginePosition(position, booksByMarket);
		const list = byUser.get(position.userId);
		if (list) {
			list.push(view);
		} else {
			byUser.set(position.userId, [view]);
		}
	}

	return byUser;
}

// return open positions for a user, optionally filter them for a single market
export function getUserOpenPositions(
	userId: string,
	marketId?: string,
): EnginePosition[] {
	const booksByMarket = buildOrderbooksByMarket();
	const result: EnginePosition[] = [];

	for (const position of positions.values()) {
		if (position.userId === INSURANCE_FUND_USER_ID) continue;
		if (position.userId !== userId) continue;
		if (marketId && position.marketId !== marketId) continue;
		result.push(toEnginePosition(position, booksByMarket));
	}

	return result;
}
