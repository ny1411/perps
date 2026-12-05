import type {
	AdlMatchRecord,
	LiquidationRecord,
} from 'commons';
import { Money } from '../../utils/money';
import {
	getFeeConfig,
	getUserFeeRates,
	recordCollectedLiquidationFee,
	recordCollectedTradingFee,
	recordUserTradeVolume,
} from '../fees';
import {
	applyMatchFill,
	getSortedPrices,
} from '../matching/bookHelpers';
import type {
	Bid,
	MatchFill,
	OpenOrder,
	Orderbook,
	Position,
} from '../order.types';
import {
	INSURANCE_FUND_USER_ID,
	balances,
	fillsByMarket,
	getPositionKey,
	positions,
} from '../orderbook';
import { DEFAULT_MAX_LEVERAGE } from '../pricing/funding';
import { settleParticipantFills } from '../settlements';
import { executeAdlDeleverage } from './adl';
import {
	creditBankruptcySurplusToInsuranceFund,
	debitBadDebtFromInsuranceFund,
	getInsuranceFundAllowableDrawdown,
	recordLiquidationEvent,
} from './insuranceFund';

export type PositionRiskMetrics = {
	markPrice: Money;
	qty: Money;
	entryPrice: Money;
	isolatedMargin: Money;
	maintenanceMarginRate: Money;
	maintenanceLeverage: Money;
	positionNotional: Money;
	unrealizedPnl: Money;
	accountValue: Money;
	maintenanceMargin: Money;
	backstopThreshold: Money;
	marginAvailable: Money;
	liquidationPrice: Money;
	bankruptcyPrice: Money;
	isLiquidatable: boolean;
	isBackstopEligible: boolean;
};

export type LiquidationRunResult = {
	liquidationRecords: LiquidationRecord[];
	bookFills: MatchFill[];
	touchedUsers: Set<string>;
};

export function getMarketMaxLeverage(orderbook?: Pick<Orderbook, 'maxLeverage'>): number {
	return orderbook?.maxLeverage ?? DEFAULT_MAX_LEVERAGE;
}

/**
 * Hyperliquid maintenance margin fraction: half the initial margin at max leverage.
 * With fixed maxLeverage = 50, MMF = 1 / (2 * 50) = 0.01 (1.0%, 100x maintenance leverage).
 */
export function getMaintenanceMarginRate(
	orderbook?: Pick<Orderbook, 'maxLeverage'>,
): Money {
	const maxLeverage = getMarketMaxLeverage(orderbook);
	return new Money(1).div(new Money(maxLeverage).times(2));
}

export function computeBankruptcyPrice(
	side: 'long' | 'short',
	entryPrice: Money | string,
	qty: Money | string,
	margin: Money | string,
): Money {
	const sideNum = side === 'long' ? 1 : -1;
	const entry = entryPrice instanceof Money ? entryPrice : new Money(entryPrice);
	const qtyMoney = qty instanceof Money ? qty : new Money(qty);
	const marginMoney = margin instanceof Money ? margin : new Money(margin);
	if (!qtyMoney.gt(0)) return new Money(0);
	const raw = entry.minus(marginMoney.times(sideNum).div(qtyMoney));
	return Money.max(new Money(0), raw);
}

/**
 * Evaluates Hyperliquid's isolated-margin liquidation metrics at markPrice:
 * - AccountValue = IsolatedMargin + UPnL
 * - MaintenanceMargin = l * Q * P, where l = 1 / MaintenanceLeverage
 * - MarginAvailable = AccountValue - MaintenanceMargin
 * - P_liq = P - side * MarginAvailable / (Q * (1 - l * side))
 */
export function calculatePositionRiskMetrics(
	position: Position,
	markPrice: Money,
	orderbook?: Pick<Orderbook, 'maxLeverage'>,
): PositionRiskMetrics {
	const sideNum = position.side === 'long' ? 1 : -1;
	const qty = new Money(position.qty);
	const entryPrice = new Money(position.entryPrice);
	const isolatedMargin = new Money(position.margin);
	const l = getMaintenanceMarginRate(orderbook);
	const maintenanceLeverage = new Money(1).div(l);

	const positionNotional = qty.times(markPrice);
	const unrealizedPnl = (
		position.side === 'long'
			? markPrice.minus(entryPrice)
			: entryPrice.minus(markPrice)
	).times(qty);
	const accountValue = isolatedMargin.plus(unrealizedPnl);
	const maintenanceMargin = positionNotional.times(l);
	const backstopThreshold = maintenanceMargin.times(2).div(3);
	const marginAvailable = accountValue.minus(maintenanceMargin);

	const denom = qty.times(new Money(1).minus(l.times(sideNum)));
	const rawLiqPrice =
		denom.gt(0)
			? markPrice.minus(marginAvailable.times(sideNum).div(denom))
			: new Money(0);
	const roundedLiqPrice =
		position.side === 'long'
			? rawLiqPrice.toDecimalPlaces(20, Money.ROUND_FLOOR)
			: rawLiqPrice.toDecimalPlaces(20, Money.ROUND_CEIL);
	const liquidationPrice = Money.max(new Money(0), roundedLiqPrice);
	const bankruptcyPrice = computeBankruptcyPrice(
		position.side,
		entryPrice,
		qty,
		isolatedMargin,
	);

	return {
		markPrice,
		qty,
		entryPrice,
		isolatedMargin,
		maintenanceMarginRate: l,
		maintenanceLeverage,
		positionNotional,
		unrealizedPnl,
		accountValue,
		maintenanceMargin,
		backstopThreshold,
		marginAvailable,
		liquidationPrice,
		bankruptcyPrice,
		isLiquidatable: marginAvailable.lte(0),
		isBackstopEligible: accountValue.lt(backstopThreshold),
	};
}

export function cancelUserOrdersInMarket(
	orderbook: Orderbook,
	userId: string,
	sideFilter?: 'buy' | 'sell',
): boolean {
	const balance = balances.get(userId);
	let cancelledAny = false;

	const cancelFromLevels = (levels: Map<string, Bid>) => {
		for (const [price, level] of levels.entries()) {
			const kept: OpenOrder[] = [];
			for (const order of level.openOrders) {
				if (order.userId !== userId) {
					kept.push(order);
					continue;
				}
				cancelledAny = true;
				const remainingQty = new Money(order.qty).minus(order.filledQty);
				const releasedMargin =
					order.remainingMargin !== undefined
						? new Money(order.remainingMargin)
						: new Money(order.initialMargin ?? '0')
								.times(remainingQty)
								.div(order.qty);
				const releasedFeeReserve =
					order.remainingFeeReserve !== undefined
						? new Money(order.remainingFeeReserve)
						: new Money(0);
				const totalReleased = releasedMargin.plus(releasedFeeReserve);
				order.remainingMargin = '0';
				order.remainingFeeReserve = '0';

				level.availableQty = Money.max(
					new Money(0),
					new Money(level.availableQty).minus(remainingQty),
				).toFixed();

				if (balance && totalReleased.gt(0)) {
					balance.locked = new Money(balance.locked)
						.minus(totalReleased)
						.toFixed();
					balance.available = new Money(balance.available)
						.plus(totalReleased)
						.toFixed();
				}
			}

			level.openOrders = kept;
			if (level.openOrders.length === 0) {
				levels.delete(price);
			}
		}
	};

	if (!sideFilter || sideFilter === 'buy') {
		cancelFromLevels(orderbook.bids);
	}
	if (!sideFilter || sideFilter === 'sell') {
		cancelFromLevels(orderbook.asks);
	}

	return cancelledAny;
}

function cancelExcessClosingOrdersAfterAdl(
	orderbook: Orderbook,
	userId: string,
): void {
	const pos = positions.get(getPositionKey(userId, orderbook.marketId));
	if (!pos) {
		cancelUserOrdersInMarket(orderbook, userId);
		return;
	}
	const closingSide: 'buy' | 'sell' = pos.side === 'long' ? 'sell' : 'buy';
	const closingBook = closingSide === 'buy' ? orderbook.bids : orderbook.asks;
	let restingClosingQty = new Money(0);
	for (const level of closingBook.values()) {
		for (const order of level.openOrders) {
			if (order.userId !== userId) continue;
			const rem = new Money(order.qty).minus(order.filledQty);
			if (rem.gt(0)) restingClosingQty = restingClosingQty.plus(rem);
		}
	}
	if (restingClosingQty.gt(pos.qty)) {
		cancelUserOrdersInMarket(orderbook, userId, closingSide);
	}
}

function findNextLiquidationMaker(
	orderbook: Orderbook,
	liqSide: 'buy' | 'sell',
	excludedUserId: string,
	bankruptcyPrice: Money,
): { price: string; maker: OpenOrder } | undefined {
	const oppositeLevels = liqSide === 'buy' ? orderbook.asks : orderbook.bids;
	for (const price of getSortedPrices(oppositeLevels, liqSide)) {
		const candidate = new Money(price);
		// Un-capped up to bankruptcy price: longs sell >= P_bank, shorts buy <= P_bank
		const withinBankruptcy =
			liqSide === 'sell'
				? candidate.gte(bankruptcyPrice)
				: candidate.lte(bankruptcyPrice);
		if (!withinBankruptcy) break;

		const level = oppositeLevels.get(price)!;
		const maker = level.openOrders.find(
			(order) =>
				order.userId !== excludedUserId &&
				new Money(order.qty).minus(order.filledQty).gt(0),
		);
		if (maker) {
			return { price, maker };
		}
	}
	return undefined;
}

function pushFillHistory(orderbook: Orderbook, fill: MatchFill): void {
	const marketFills = fillsByMarket.get(orderbook.marketId) ?? [];
	marketFills.push(fill);
	if (marketFills.length > 1000) {
		marketFills.splice(0, marketFills.length - 1000);
	}
	fillsByMarket.set(orderbook.marketId, marketFills);
}

function settleBookMakerForFill(
	orderbook: Orderbook,
	fill: MatchFill,
	timestampMs: number,
	isReplay?: boolean,
): void {
	const price = new Money(fill.price);
	const qty = new Money(fill.qty);
	const makerSide: 'buy' | 'sell' = fill.takerSide === 'buy' ? 'sell' : 'buy';
	const makerFeesInfo = getUserFeeRates(fill.makerId, timestampMs);

	const makerResult = settleParticipantFills({
		userId: fill.makerId,
		marketId: fill.marketId,
		symbol: fill.symbol,
		tradeSide: makerSide,
		price,
		qty,
		leverage: new Money(fill.makerLeverage),
		reservedOrderMargin: new Money(fill.makerReservedMargin),
		reservedOrderFee: new Money(fill.makerReservedFee ?? '0'),
		feeRate: makerFeesInfo.makerFeeRate,
		timestampMs,
		isReplay,
	});

	recordCollectedTradingFee(fill.marketId, 'maker', makerResult.fee);
	recordUserTradeVolume(fill.makerId, price.times(qty), timestampMs);

	fill.makerFee = makerResult.fee.toFixed();
	fill.makerFeeRate = makerFeesInfo.makerFeeRate.toFixed();
	fill.makerTier = makerFeesInfo.tier.name;
	fill.makerRealizedPnl = makerResult.realizedPnl.toFixed();
}

function transferToInsuranceVault(
	orderbook: Orderbook,
	side: 'long' | 'short',
	qty: Money,
	entryPrice: Money,
	effectiveMargin: Money,
): void {
	if (!qty.gt(0)) return;
	const vaultKey = getPositionKey(INSURANCE_FUND_USER_ID, orderbook.marketId);
	const existing = positions.get(vaultKey);

	if (!existing) {
		const leverage = effectiveMargin.gt(0)
			? entryPrice.times(qty).div(effectiveMargin).toFixed()
			: String(DEFAULT_MAX_LEVERAGE);
		positions.set(vaultKey, {
			userId: INSURANCE_FUND_USER_ID,
			marketId: orderbook.marketId,
			symbol: orderbook.symbol,
			side,
			qty: qty.toFixed(),
			entryPrice: entryPrice.toFixed(),
			margin: effectiveMargin.toFixed(),
			leverage,
			realizedPnl: '0',
			cumulativeFunding: '0',
		});
		return;
	}

	const existingQty = new Money(existing.qty);
	const existingMargin = new Money(existing.margin);
	const existingEntry = new Money(existing.entryPrice);

	if (existing.side === side) {
		const newQty = existingQty.plus(qty);
		const weightedEntry = existingEntry
			.times(existingQty)
			.plus(entryPrice.times(qty))
			.div(newQty);
		const newMargin = existingMargin.plus(effectiveMargin);
		existing.qty = newQty.toFixed();
		existing.entryPrice = weightedEntry.toFixed();
		existing.margin = newMargin.toFixed();
		existing.leverage = newMargin.gt(0)
			? weightedEntry.times(newQty).div(newMargin).toFixed()
			: String(DEFAULT_MAX_LEVERAGE);
		return;
	}

	// Netting opposite positions on the Vault preserves exact collateral conservation
	const closeQty = Money.min(existingQty, qty);
	const isExistingFull = closeQty.equals(existingQty);
	const isIncomingFull = closeQty.equals(qty);

	const releasedExistingMargin = isExistingFull
		? existingMargin
		: existingMargin.times(closeQty).div(existingQty);
	const releasedIncomingMargin = isIncomingFull
		? effectiveMargin
		: effectiveMargin.times(closeQty).div(qty);

	const nettedPnl = (
		existing.side === 'long'
			? entryPrice.minus(existingEntry)
			: existingEntry.minus(entryPrice)
	).times(closeQty);
	const netEquity = releasedExistingMargin
		.plus(releasedIncomingMargin)
		.plus(nettedPnl);

	if (netEquity.gt(0)) {
		creditBankruptcySurplusToInsuranceFund(netEquity);
	} else if (netEquity.lt(0)) {
		debitBadDebtFromInsuranceFund(netEquity.neg());
	}

	if (isExistingFull && isIncomingFull) {
		positions.delete(vaultKey);
	} else if (isExistingFull) {
		const remQty = qty.minus(closeQty);
		const remMargin = effectiveMargin.minus(releasedIncomingMargin);
		existing.side = side;
		existing.qty = remQty.toFixed();
		existing.entryPrice = entryPrice.toFixed();
		existing.margin = remMargin.toFixed();
		existing.leverage = remMargin.gt(0)
			? entryPrice.times(remQty).div(remMargin).toFixed()
			: String(DEFAULT_MAX_LEVERAGE);
	} else {
		const remQty = existingQty.minus(closeQty);
		const remMargin = existingMargin.minus(releasedExistingMargin);
		existing.qty = remQty.toFixed();
		existing.margin = remMargin.toFixed();
		existing.leverage = remMargin.gt(0)
			? existingEntry.times(remQty).div(remMargin).toFixed()
			: String(DEFAULT_MAX_LEVERAGE);
	}
}

export function unwindVaultPositionOnBook(
	orderbook: Orderbook,
	timestampMs: number,
	options?: { isReplay?: boolean },
): {
	bookFills: MatchFill[];
	touchedUsers: Set<string>;
} {
	const bookFills: MatchFill[] = [];
	const touchedUsers = new Set<string>();
	const vaultKey = getPositionKey(INSURANCE_FUND_USER_ID, orderbook.marketId);
	const vaultPos = positions.get(vaultKey);
	if (!vaultPos || !new Money(vaultPos.qty).gt(0)) {
		return { bookFills, touchedUsers };
	}

	const closeSide: 'buy' | 'sell' = vaultPos.side === 'long' ? 'sell' : 'buy';
	const oppositeLevels = closeSide === 'buy' ? orderbook.asks : orderbook.bids;
	const syntheticOrder: OpenOrder = {
		userId: INSURANCE_FUND_USER_ID,
		originalOrderId: `vault-unwind-${timestampMs}`,
		qty: vaultPos.qty,
		filledQty: '0',
		leverage: vaultPos.leverage,
	};

	while (true) {
		const liveVault = positions.get(vaultKey);
		if (!liveVault) break;
		const remVaultQty = new Money(liveVault.qty);
		if (!remVaultQty.gt(0)) break;

		const allowable = getInsuranceFundAllowableDrawdown();
		const sortedPrices = getSortedPrices(oppositeLevels, closeSide);
		let matched: { price: string; maker: OpenOrder } | undefined;

		for (const priceStr of sortedPrices) {
			const level = oppositeLevels.get(priceStr)!;
			const maker = level.openOrders.find(
				(o) =>
					o.userId !== INSURANCE_FUND_USER_ID &&
					new Money(o.qty).minus(o.filledQty).gt(0),
			);
			if (!maker) continue;

			const price = new Money(priceStr);
			const makerRem = new Money(maker.qty).minus(maker.filledQty);
			const candidateQty = Money.min(remVaultQty, makerRem);
			const isFullClose = candidateQty.equals(remVaultQty);
			const releasedMargin = isFullClose
				? new Money(liveVault.margin)
				: new Money(liveVault.margin).times(candidateQty).div(remVaultQty);
			const closePnl = (
				liveVault.side === 'long'
					? price.minus(liveVault.entryPrice)
					: new Money(liveVault.entryPrice).minus(price)
			).times(candidateQty);
			const netEquity = releasedMargin.plus(closePnl);

			if (netEquity.gte(0) || netEquity.neg().lte(allowable)) {
				matched = { price: priceStr, maker };
			}
			break;
		}

		if (!matched) break;

		const { price: priceStr, maker } = matched;
		const price = new Money(priceStr);
		const makerRem = new Money(maker.qty).minus(maker.filledQty);
		const fillQty = Money.min(remVaultQty, makerRem);
		const isFullClose = fillQty.equals(remVaultQty);

		const vaultMargin = new Money(liveVault.margin);
		const releasedMargin = isFullClose
			? vaultMargin
			: vaultMargin.times(fillQty).div(remVaultQty);
		const closePnl = (
			liveVault.side === 'long'
				? price.minus(liveVault.entryPrice)
				: new Money(liveVault.entryPrice).minus(price)
		).times(fillQty);
		const netEquity = releasedMargin.plus(closePnl);

		if (netEquity.gt(0)) {
			creditBankruptcySurplusToInsuranceFund(netEquity);
		} else if (netEquity.lt(0)) {
			debitBadDebtFromInsuranceFund(netEquity.neg());
		}

		const fill = applyMatchFill({
			orderbook,
			oppositeLevels,
			price: priceStr,
			maker,
			incoming: syntheticOrder,
			side: closeSide,
			fillQty,
			incomingFinal: isFullClose,
			makerFinal: makerRem.equals(fillQty),
			takerLeverage: liveVault.leverage,
			consumeTakerReserves: false,
		});
		fill.timestamp = timestampMs;

		settleBookMakerForFill(orderbook, fill, timestampMs, options?.isReplay);
		fill.takerFee = '0';
		fill.takerRealizedPnl = closePnl.toFixed();
		pushFillHistory(orderbook, fill);
		bookFills.push(fill);
		touchedUsers.add(maker.userId);

		if (isFullClose) {
			positions.delete(vaultKey);
		} else {
			liveVault.qty = remVaultQty.minus(fillQty).toFixed();
			liveVault.margin = vaultMargin.minus(releasedMargin).toFixed();
			liveVault.realizedPnl = new Money(liveVault.realizedPnl)
				.plus(closePnl)
				.toFixed();
		}
	}

	return { bookFills, touchedUsers };
}

function checkVaultPositionRisk(
	orderbook: Orderbook,
	markPrice: Money,
	timestampMs: number,
	options?: { isReplay?: boolean },
): {
	bookFills: MatchFill[];
	liquidationRecord: LiquidationRecord | null;
	touchedUsers: Set<string>;
} {
	const unwind = unwindVaultPositionOnBook(orderbook, timestampMs, options);
	const touchedUsers = new Set<string>(unwind.touchedUsers);

	const vaultKey = getPositionKey(INSURANCE_FUND_USER_ID, orderbook.marketId);
	const vaultPos = positions.get(vaultKey);
	if (!vaultPos || !new Money(vaultPos.qty).gt(0)) {
		return {
			bookFills: unwind.bookFills,
			liquidationRecord: null,
			touchedUsers,
		};
	}

	const qty = new Money(vaultPos.qty);
	const entry = new Money(vaultPos.entryPrice);
	const margin = new Money(vaultPos.margin);
	const uPnl = (
		vaultPos.side === 'long' ? markPrice.minus(entry) : entry.minus(markPrice)
	).times(qty);
	const equity = margin.plus(uPnl);

	if (equity.gte(0)) {
		return {
			bookFills: unwind.bookFills,
			liquidationRecord: null,
			touchedUsers,
		};
	}

	const badDebt = equity.neg();
	const debit = debitBadDebtFromInsuranceFund(badDebt);
	const adjustedMargin = margin.plus(debit.coveredAmount);
	vaultPos.margin = adjustedMargin.toFixed();

	if (!debit.breachedAdlThreshold) {
		return {
			bookFills: unwind.bookFills,
			liquidationRecord: null,
			touchedUsers,
		};
	}

	const bankruptcyPrice = computeBankruptcyPrice(
		vaultPos.side,
		entry,
		qty,
		adjustedMargin,
	);
	const adlResult = executeAdlDeleverage({
		orderbook,
		bankruptSide: vaultPos.side,
		bankruptUserId: INSURANCE_FUND_USER_ID,
		qtyToClose: qty,
		executionPrice: bankruptcyPrice,
		markPrice,
	});

	for (const uid of adlResult.touchedUsers) {
		touchedUsers.add(uid);
		cancelExcessClosingOrdersAfterAdl(orderbook, uid);
	}

	if (adlResult.remainingQty.isZero()) {
		positions.delete(vaultKey);
	} else {
		const remainingMargin = adjustedMargin.times(adlResult.remainingQty).div(qty);
		vaultPos.qty = adlResult.remainingQty.toFixed();
		vaultPos.margin = remainingMargin.toFixed();
	}

	let record: LiquidationRecord | null = null;
	if (adlResult.adledQty.gt(0)) {
		record = {
			id: `liq-vault-${orderbook.marketId}-${timestampMs}`,
			marketId: orderbook.marketId,
			symbol: orderbook.symbol,
			userId: INSURANCE_FUND_USER_ID,
			side: vaultPos.side,
			qty: qty.toFixed(),
			entryPrice: entry.toFixed(),
			markPrice: markPrice.toFixed(),
			liquidationPrice: bankruptcyPrice.toFixed(),
			bankruptcyPrice: bankruptcyPrice.toFixed(),
			bookFilledQty: '0',
			backstopQty: '0',
			adlQty: adlResult.adledQty.toFixed(),
			liquidationFee: '0',
			bankruptcySurplus: '0',
			badDebt: debit.coveredAmount.toFixed(),
			adlMatches: adlResult.matches,
			reason: 'mark_price',
			timestamp: timestampMs,
		};
		recordLiquidationEvent(record);
	}

	return {
		bookFills: unwind.bookFills,
		liquidationRecord: record,
		touchedUsers,
	};
}

export function liquidatePosition(
	orderbook: Orderbook,
	position: Position,
	markPrice: Money,
	reason: LiquidationRecord['reason'],
	timestampMs: number,
	options?: { isReplay?: boolean },
): {
	record: LiquidationRecord | null;
	bookFills: MatchFill[];
	touchedUsers: Set<string>;
} {
	const posKey = getPositionKey(position.userId, orderbook.marketId);
	const livePos = positions.get(posKey);
	if (!livePos || !new Money(livePos.qty).gt(0)) {
		return { record: null, bookFills: [], touchedUsers: new Set() };
	}

	const initialMetrics = calculatePositionRiskMetrics(livePos, markPrice, orderbook);
	const shouldTriggerFromFunding =
		reason === 'funding_shortfall' || reason === 'margin_exhausted';
	if (!initialMetrics.isLiquidatable && !shouldTriggerFromFunding) {
		return { record: null, bookFills: [], touchedUsers: new Set() };
	}

	const touchedUsers = new Set<string>();
	const bookFills: MatchFill[] = [];

	// Cancel user's open orders in this market so closing orders can't flip unmargined later
	if (cancelUserOrdersInMarket(orderbook, livePos.userId)) {
		touchedUsers.add(livePos.userId);
	}

	const userBalance = balances.get(livePos.userId);
	const liqSide: 'buy' | 'sell' = livePos.side === 'long' ? 'sell' : 'buy';
	const oppositeLevels = liqSide === 'buy' ? orderbook.asks : orderbook.bids;
	const liquidationFeeRate = getFeeConfig().liquidationFeeRate;

	const syntheticOrder: OpenOrder = {
		userId: livePos.userId,
		originalOrderId: `liq-${livePos.userId}-${timestampMs}`,
		qty: livePos.qty,
		filledQty: '0',
		leverage: livePos.leverage,
	};

	let bookFilledQty = new Money(0);
	let totalLiquidationFee = new Money(0);
	const initialQty = initialMetrics.qty;

	// Step 1: Immediate 100% market-order liquidation on the orderbook down to bankruptcy price
	while (true) {
		const currentPos = positions.get(posKey);
		if (!currentPos) break;

		const currentQty = new Money(currentPos.qty);
		if (!currentQty.gt(0)) break;

		const currentBankruptcyPrice = computeBankruptcyPrice(
			currentPos.side,
			currentPos.entryPrice,
			currentQty,
			currentPos.margin,
		);

		const match = findNextLiquidationMaker(
			orderbook,
			liqSide,
			currentPos.userId,
			currentBankruptcyPrice,
		);
		if (!match) break;

		const { price: priceStr, maker } = match;
		const fillPrice = new Money(priceStr);
		const makerRemaining = new Money(maker.qty).minus(maker.filledQty);
		const fillQty = Money.min(currentQty, makerRemaining);
		const isFullClose = fillQty.equals(currentQty);

		const currentMargin = new Money(currentPos.margin);
		const releasedMargin = isFullClose
			? currentMargin
			: currentMargin.times(fillQty).div(currentQty);

		const closePnl = (
			currentPos.side === 'long'
				? fillPrice.minus(currentPos.entryPrice)
				: new Money(currentPos.entryPrice).minus(fillPrice)
		).times(fillQty);

		// Isolated margin guarantee: available balance never backs liquidation losses
		const equityAfterFill = Money.max(
			new Money(0),
			releasedMargin.plus(closePnl),
		);
		const targetLiqFee = fillPrice
			.times(fillQty)
			.times(liquidationFeeRate)
			.toDecimalPlaces(20, Money.ROUND_DOWN);
		const collectedLiqFee = Money.min(equityAfterFill, targetLiqFee);
		const leftoverEquity = equityAfterFill.minus(collectedLiqFee);

		const fill = applyMatchFill({
			orderbook,
			oppositeLevels,
			price: priceStr,
			maker,
			incoming: syntheticOrder,
			side: liqSide,
			fillQty,
			incomingFinal: isFullClose,
			makerFinal: makerRemaining.equals(fillQty),
			takerLeverage: currentPos.leverage,
			consumeTakerReserves: false,
		});
		fill.timestamp = timestampMs;

		settleBookMakerForFill(orderbook, fill, timestampMs, options?.isReplay);
		recordCollectedLiquidationFee(orderbook.marketId, collectedLiqFee);

		if (userBalance) {
			if (isFullClose) {
				userBalance.locked = new Money(userBalance.locked)
					.minus(releasedMargin)
					.toFixed();
				if (leftoverEquity.gt(0)) {
					userBalance.available = new Money(userBalance.available)
						.plus(leftoverEquity)
						.toFixed();
				}
			} else {
				const netLockedReduction = releasedMargin.minus(leftoverEquity);
				userBalance.locked = new Money(userBalance.locked)
					.minus(netLockedReduction)
					.toFixed();
			}
		}

		if (isFullClose) {
			positions.delete(posKey);
		} else {
			const nextQty = currentQty.minus(fillQty);
			const nextMargin = currentMargin
				.minus(releasedMargin)
				.plus(leftoverEquity);
			currentPos.qty = nextQty.toFixed();
			currentPos.margin = nextMargin.toFixed();
			currentPos.realizedPnl = new Money(currentPos.realizedPnl)
				.plus(closePnl)
				.toFixed();
			if (nextMargin.gt(0)) {
				currentPos.leverage = new Money(currentPos.entryPrice)
					.times(nextQty)
					.div(nextMargin)
					.toFixed();
			}
		}

		fill.takerFee = collectedLiqFee.toFixed();
		fill.takerRealizedPnl = closePnl.toFixed();
		pushFillHistory(orderbook, fill);
		bookFills.push(fill);

		bookFilledQty = bookFilledQty.plus(fillQty);
		totalLiquidationFee = totalLiquidationFee.plus(collectedLiqFee);
		touchedUsers.add(maker.userId);
		touchedUsers.add(currentPos.userId);
	}

	// Step 2: Backstop Liquidator Vault (Insurance Fund) + Binance ADL when equity < 2/3 * MM
	let backstopQty = new Money(0);
	let adlQty = new Money(0);
	let bankruptcySurplus = new Money(0);
	let badDebtRecorded = new Money(0);
	let adlMatches: AdlMatchRecord[] = [];
	let finalBankruptcyPrice = initialMetrics.bankruptcyPrice;

	const remainingPos = positions.get(posKey);
	if (remainingPos && new Money(remainingPos.qty).gt(0)) {
		const postMetrics = calculatePositionRiskMetrics(
			remainingPos,
			markPrice,
			orderbook,
		);
		finalBankruptcyPrice = postMetrics.bankruptcyPrice;

		if (
			postMetrics.isBackstopEligible ||
			(shouldTriggerFromFunding && postMetrics.marginAvailable.lte(0))
		) {
			const remQty = postMetrics.qty;
			const remMargin = postMetrics.isolatedMargin;
			const entryPrice = postMetrics.entryPrice;

			// Close user's isolated position immediately; remaining isolated margin is forfeited
			positions.delete(posKey);
			if (userBalance && remMargin.gt(0)) {
				userBalance.locked = new Money(userBalance.locked)
					.minus(remMargin)
					.toFixed();
			}
			touchedUsers.add(remainingPos.userId);

			if (postMetrics.accountValue.gte(0)) {
				bankruptcySurplus = postMetrics.accountValue;
				if (bankruptcySurplus.gt(0)) {
					creditBankruptcySurplusToInsuranceFund(bankruptcySurplus);
				}
				const vaultEffectiveMargin = remMargin.minus(bankruptcySurplus);
				backstopQty = remQty;
				transferToInsuranceVault(
					orderbook,
					remainingPos.side,
					remQty,
					entryPrice,
					vaultEffectiveMargin,
				);
			} else {
				const rawBadDebt = postMetrics.accountValue.neg();
				const debit = debitBadDebtFromInsuranceFund(rawBadDebt);
				badDebtRecorded = debit.coveredAmount;
				const adjustedMargin = remMargin.plus(debit.coveredAmount);

				if (!debit.breachedAdlThreshold) {
					backstopQty = remQty;
					transferToInsuranceVault(
						orderbook,
						remainingPos.side,
						remQty,
						entryPrice,
						adjustedMargin,
					);
				} else {
					const adlPrice = computeBankruptcyPrice(
						remainingPos.side,
						entryPrice,
						remQty,
						adjustedMargin,
					);
					finalBankruptcyPrice = adlPrice;

					const adlResult = executeAdlDeleverage({
						orderbook,
						bankruptSide: remainingPos.side,
						bankruptUserId: remainingPos.userId,
						qtyToClose: remQty,
						executionPrice: adlPrice,
						markPrice,
					});

					adlQty = adlResult.adledQty;
					adlMatches = adlResult.matches;

					for (const uid of adlResult.touchedUsers) {
						touchedUsers.add(uid);
						cancelExcessClosingOrdersAfterAdl(orderbook, uid);
					}

					if (adlResult.remainingQty.gt(0)) {
						const leftoverMargin = adjustedMargin
							.times(adlResult.remainingQty)
							.div(remQty);
						backstopQty = adlResult.remainingQty;
						transferToInsuranceVault(
							orderbook,
							remainingPos.side,
							adlResult.remainingQty,
							entryPrice,
							leftoverMargin,
						);
					}
				}
			}

			if (backstopQty.gt(0)) {
				const vaultUnwind = unwindVaultPositionOnBook(
					orderbook,
					timestampMs,
					options,
				);
				bookFills.push(...vaultUnwind.bookFills);
				for (const uid of vaultUnwind.touchedUsers) {
					touchedUsers.add(uid);
				}
			}
		}
	}

	if (
		!bookFilledQty.gt(0) &&
		!backstopQty.gt(0) &&
		!adlQty.gt(0)
	) {
		return { record: null, bookFills, touchedUsers };
	}

	const record: LiquidationRecord = {
		id: `liq-${orderbook.marketId}-${livePos.userId}-${timestampMs}`,
		marketId: orderbook.marketId,
		symbol: orderbook.symbol,
		userId: livePos.userId,
		side: livePos.side,
		qty: initialQty.toFixed(),
		entryPrice: initialMetrics.entryPrice.toFixed(),
		markPrice: markPrice.toFixed(),
		liquidationPrice: initialMetrics.liquidationPrice.toFixed(),
		bankruptcyPrice: finalBankruptcyPrice.toFixed(),
		bookFilledQty: bookFilledQty.toFixed(),
		backstopQty: backstopQty.toFixed(),
		adlQty: adlQty.toFixed(),
		liquidationFee: totalLiquidationFee.toFixed(),
		bankruptcySurplus: bankruptcySurplus.toFixed(),
		badDebt: badDebtRecorded.toFixed(),
		adlMatches,
		reason,
		timestamp: timestampMs,
	};
	recordLiquidationEvent(record);

	return { record, bookFills, touchedUsers };
}

/**
 * Runs a full risk pass on a single market at markPrice:
 * 1. Unwinds / risk-checks any existing Insurance Fund Vault position.
 * 2. Liquidates all positions where MarginAvailable <= 0 (Hyperliquid formula).
 * 3. Returns all records, fills, and touched userIds for DB balance sync.
 */
export function runMarketRiskEngine(
	orderbook: Orderbook,
	markPrice: Money,
	timestampMs: number,
	options?: {
		isReplay?: boolean;
		reason?: LiquidationRecord['reason'];
	},
): LiquidationRunResult {
	if (!markPrice.gt(0)) {
		return {
			liquidationRecords: [],
			bookFills: [],
			touchedUsers: new Set(),
		};
	}

	const liquidationRecords: LiquidationRecord[] = [];
	const bookFills: MatchFill[] = [];
	const touchedUsers = new Set<string>();

	const vaultRisk = checkVaultPositionRisk(
		orderbook,
		markPrice,
		timestampMs,
		options,
	);
	bookFills.push(...vaultRisk.bookFills);
	if (vaultRisk.liquidationRecord) {
		liquidationRecords.push(vaultRisk.liquidationRecord);
	}
	for (const uid of vaultRisk.touchedUsers) {
		touchedUsers.add(uid);
	}

	const candidates: Array<{
		position: Position;
		metrics: PositionRiskMetrics;
		urgencyRatio: Money;
	}> = [];

	for (const position of positions.values()) {
		if (position.marketId !== orderbook.marketId) continue;
		if (position.userId === INSURANCE_FUND_USER_ID) continue;
		if (!new Money(position.qty).gt(0)) continue;

		const metrics = calculatePositionRiskMetrics(
			position,
			markPrice,
			orderbook,
		);
		if (!metrics.isLiquidatable) continue;

		const urgencyRatio = metrics.maintenanceMargin.gt(0)
			? metrics.marginAvailable.div(metrics.maintenanceMargin)
			: metrics.marginAvailable;
		candidates.push({ position, metrics, urgencyRatio });
	}

	candidates.sort((a, b) => {
		const urgencyCmp = a.urgencyRatio.comparedTo(b.urgencyRatio);
		if (urgencyCmp !== 0) return urgencyCmp;
		const notionalCmp = b.metrics.positionNotional.comparedTo(
			a.metrics.positionNotional,
		);
		if (notionalCmp !== 0) return notionalCmp;
		return a.position.userId.localeCompare(b.position.userId);
	});

	for (const candidate of candidates) {
		const res = liquidatePosition(
			orderbook,
			candidate.position,
			markPrice,
			options?.reason ?? 'mark_price',
			timestampMs,
			options,
		);
		if (res.record) {
			liquidationRecords.push(res.record);
		}
		bookFills.push(...res.bookFills);
		for (const uid of res.touchedUsers) {
			touchedUsers.add(uid);
		}
	}

	// Re-check vault risk if any new backstop positions entered the vault during this tick
	if (liquidationRecords.some((rec) => new Money(rec.backstopQty).gt(0))) {
		const postVaultRisk = checkVaultPositionRisk(
			orderbook,
			markPrice,
			timestampMs,
			options,
		);
		bookFills.push(...postVaultRisk.bookFills);
		if (postVaultRisk.liquidationRecord) {
			liquidationRecords.push(postVaultRisk.liquidationRecord);
		}
		for (const uid of postVaultRisk.touchedUsers) {
			touchedUsers.add(uid);
		}
	}

	return {
		liquidationRecords,
		bookFills,
		touchedUsers,
	};
}
