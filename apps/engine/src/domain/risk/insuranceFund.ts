import {
	DEFAULT_INSURANCE_ADL_THRESHOLD_RATIO,
	type InsuranceFundSnapshot,
	type LiquidationRecord,
} from 'commons';
import { Money } from '../../utils/money';
import type { InsuranceFundState } from '../order.types';
import {
	INSURANCE_FUND_USER_ID,
	createEmptyInsuranceFund,
	insuranceFund,
	liquidationHistory,
	positions,
} from '../orderbook';

const MAX_LIQUIDATION_HISTORY = 1000;

function syncHighWaterMark(): void {
	const current = new Money(insuranceFund.balance);
	const hwm = new Money(insuranceFund.highWaterMark);
	if (current.gt(hwm)) {
		insuranceFund.highWaterMark = current.toFixed();
	}
}

export function creditTradingFeeToInsuranceFund(amount: Money | string): void {
	const value = amount instanceof Money ? amount : new Money(amount);
	if (!value.gt(0)) return;

	insuranceFund.balance = new Money(insuranceFund.balance)
		.plus(value)
		.toFixed();
	insuranceFund.totalTradingFeeInflows = new Money(
		insuranceFund.totalTradingFeeInflows,
	)
		.plus(value)
		.toFixed();
	syncHighWaterMark();
}

export function creditLiquidationFeeToInsuranceFund(
	amount: Money | string,
): void {
	const value = amount instanceof Money ? amount : new Money(amount);
	if (!value.gt(0)) return;

	insuranceFund.balance = new Money(insuranceFund.balance)
		.plus(value)
		.toFixed();
	insuranceFund.totalLiquidationFees = new Money(
		insuranceFund.totalLiquidationFees,
	)
		.plus(value)
		.toFixed();
	syncHighWaterMark();
}

export function creditBankruptcySurplusToInsuranceFund(
	amount: Money | string,
): void {
	const value = amount instanceof Money ? amount : new Money(amount);
	if (!value.gt(0)) return;

	insuranceFund.balance = new Money(insuranceFund.balance)
		.plus(value)
		.toFixed();
	insuranceFund.totalBankruptcySurpluses = new Money(
		insuranceFund.totalBankruptcySurpluses,
	)
		.plus(value)
		.toFixed();
	syncHighWaterMark();
}

export function getInsuranceFundAdlFloor(): Money {
	const hwm = new Money(insuranceFund.highWaterMark);
	const ratio = new Money(
		insuranceFund.adlThresholdRatio || DEFAULT_INSURANCE_ADL_THRESHOLD_RATIO,
	);
	return hwm.times(ratio);
}

/**
 * Returns the maximum drawdown available from the Insurance Fund before hitting
 * either 50% of its high-water mark or 0.
 */
export function getInsuranceFundAllowableDrawdown(): Money {
	const balance = new Money(insuranceFund.balance);
	const floor = getInsuranceFundAdlFloor();
	return Money.max(new Money(0), balance.minus(floor));
}

export function debitBadDebtFromInsuranceFund(
	requestedAmount: Money | string,
): {
	coveredAmount: Money;
	uncoveredAmount: Money;
	breachedAdlThreshold: boolean;
} {
	const requested =
		requestedAmount instanceof Money
			? requestedAmount
			: new Money(requestedAmount);
	if (!requested.gt(0)) {
		return {
			coveredAmount: new Money(0),
			uncoveredAmount: new Money(0),
			breachedAdlThreshold: false,
		};
	}

	const allowable = getInsuranceFundAllowableDrawdown();
	const covered = Money.min(requested, allowable);
	const uncovered = requested.minus(covered);

	if (covered.gt(0)) {
		insuranceFund.balance = new Money(insuranceFund.balance)
			.minus(covered)
			.toFixed();
		insuranceFund.totalBadDebtPaid = new Money(insuranceFund.totalBadDebtPaid)
			.plus(covered)
			.toFixed();
	}

	const floor = getInsuranceFundAdlFloor();
	const postBalance = new Money(insuranceFund.balance);
	const breachedAdlThreshold =
		uncovered.gt(0) || postBalance.lte(0) || postBalance.lt(floor);

	return {
		coveredAmount: covered,
		uncoveredAmount: uncovered,
		breachedAdlThreshold,
	};
}

export function recordAdlOffset(offsetAmount: Money | string): void {
	const value =
		offsetAmount instanceof Money ? offsetAmount : new Money(offsetAmount);
	if (value.gt(0)) {
		insuranceFund.totalAdlOffset = new Money(insuranceFund.totalAdlOffset)
			.plus(value)
			.toFixed();
	}
	insuranceFund.adlTriggerCount += 1;
}

export function recordLiquidationEvent(record: LiquidationRecord): void {
	liquidationHistory.push(record);
	if (liquidationHistory.length > MAX_LIQUIDATION_HISTORY) {
		liquidationHistory.splice(
			0,
			liquidationHistory.length - MAX_LIQUIDATION_HISTORY,
		);
	}
	insuranceFund.liquidationCount += 1;
}

export function getLiquidationHistory(filter?: {
	marketId?: string;
	userId?: string;
	limit?: number;
}): LiquidationRecord[] {
	const limit =
		filter?.limit !== undefined &&
		Number.isFinite(filter.limit) &&
		filter.limit > 0
			? Math.min(Math.floor(filter.limit), MAX_LIQUIDATION_HISTORY)
			: 100;

	const filtered = liquidationHistory.filter((entry) => {
		if (filter?.marketId && entry.marketId !== filter.marketId) return false;
		if (
			filter?.userId &&
			entry.userId !== filter.userId &&
			!entry.adlMatches.some((match) => match.userId === filter.userId)
		) {
			return false;
		}
		return true;
	});

	return filtered.slice(-limit).reverse().map((entry) => ({
		...entry,
		adlMatches: entry.adlMatches.map((match) => ({ ...match })),
	}));
}

export function getInsuranceFundSnapshot(): InsuranceFundSnapshot {
	let vaultPositionCount = 0;
	for (const position of positions.values()) {
		if (
			position.userId === INSURANCE_FUND_USER_ID &&
			new Money(position.qty).gt(0)
		) {
			vaultPositionCount += 1;
		}
	}

	return {
		...insuranceFund,
		vaultPositionCount,
	};
}

export function restoreInsuranceFundState(
	nextState?: Partial<InsuranceFundState>,
	fallbackFeeBalance?: string,
	fallbackTradingFees?: string,
	fallbackLiquidationFees?: string,
): void {
	const empty = createEmptyInsuranceFund();
	if (!nextState) {
		const seedBalance = fallbackFeeBalance ?? empty.balance;
		Object.assign(insuranceFund, {
			...empty,
			balance: seedBalance,
			highWaterMark: seedBalance,
			totalTradingFeeInflows: fallbackTradingFees ?? empty.totalTradingFeeInflows,
			totalLiquidationFees:
				fallbackLiquidationFees ?? empty.totalLiquidationFees,
		});
		return;
	}

	Object.assign(insuranceFund, {
		balance: nextState.balance ?? empty.balance,
		highWaterMark: nextState.highWaterMark ?? nextState.balance ?? empty.highWaterMark,
		adlThresholdRatio:
			nextState.adlThresholdRatio ?? empty.adlThresholdRatio,
		totalTradingFeeInflows:
			nextState.totalTradingFeeInflows ?? empty.totalTradingFeeInflows,
		totalLiquidationFees:
			nextState.totalLiquidationFees ?? empty.totalLiquidationFees,
		totalBankruptcySurpluses:
			nextState.totalBankruptcySurpluses ?? empty.totalBankruptcySurpluses,
		totalBadDebtPaid: nextState.totalBadDebtPaid ?? empty.totalBadDebtPaid,
		totalAdlOffset: nextState.totalAdlOffset ?? empty.totalAdlOffset,
		adlTriggerCount:
			typeof nextState.adlTriggerCount === 'number'
				? nextState.adlTriggerCount
				: empty.adlTriggerCount,
		liquidationCount:
			typeof nextState.liquidationCount === 'number'
				? nextState.liquidationCount
				: empty.liquidationCount,
	});
}

export function resetInsuranceFundState(): void {
	liquidationHistory.length = 0;
	Object.assign(insuranceFund, createEmptyInsuranceFund());
}
