import { Money } from '../../utils/money';
import { getFeeConfig } from '../fees';
import type { Orderbook, Position } from '../order.types';
import { debitBadDebtFromInsuranceFund } from './insuranceFund';
import { liquidatePosition } from './liquidation';

/**
 * Returns the configured liquidation clearance fee rate (default 1.0% / 0.01 per fill).
 */
export function getConfiguredLiquidationFeeRate(): Money {
	return getFeeConfig().liquidationFeeRate;
}

export type LiquidationRequest = {
	orderbook: Orderbook;
	position: Position;
	markPrice: Money;
	shortfall: Money;
	remainingMargin: Money;
	reason: 'funding_shortfall' | 'margin_exhausted';
	timestampMs: number;
	isReplay?: boolean;
};

export type LiquidationResult = {
	queued: boolean;
	liquidated: boolean;
};

export type InsuranceFundCoverageRequest = {
	marketId: string;
	symbol: string;
	userId: string;
	shortfall: Money;
	timestampMs: number;
	isReplay?: boolean;
};

export type InsuranceFundCoverageResult = {
	coveredAmount: Money;
	uncoveredAmount: Money;
};

export type FundingRiskHandlers = {
	onLiquidationRequested?: (request: LiquidationRequest) => LiquidationResult;
	onInsuranceCoverageRequested?: (
		request: InsuranceFundCoverageRequest,
	) => InsuranceFundCoverageResult;
};

const defaultHandlers: FundingRiskHandlers = {};

/**
 * Allows tests or future risk modules to inject liquidation and insurance fund handlers.
 */
export function setFundingRiskHandlers(handlers: FundingRiskHandlers) {
	defaultHandlers.onLiquidationRequested = handlers.onLiquidationRequested;
	defaultHandlers.onInsuranceCoverageRequested =
		handlers.onInsuranceCoverageRequested;
}

export function resetFundingRiskHandlers() {
	defaultHandlers.onLiquidationRequested = undefined;
	defaultHandlers.onInsuranceCoverageRequested = undefined;
}

/**
 * Liquidates a position when funding obligations exhaust isolated margin.
 */
export function requestPositionLiquidation(
	request: LiquidationRequest,
): LiquidationResult {
	if (defaultHandlers.onLiquidationRequested) {
		return defaultHandlers.onLiquidationRequested(request);
	}

	const res = liquidatePosition(
		request.orderbook,
		request.position,
		request.markPrice,
		request.reason,
		request.timestampMs,
		{ isReplay: request.isReplay },
	);

	return {
		queued: true,
		liquidated: res.record !== null,
	};
}

/**
 * Covers unpaid funding or isolated close shortfalls from the global Insurance Fund
 * up to its 50% drawdown / zero floor.
 */
export function requestInsuranceFundCoverage(
	request: InsuranceFundCoverageRequest,
): InsuranceFundCoverageResult {
	if (defaultHandlers.onInsuranceCoverageRequested) {
		return defaultHandlers.onInsuranceCoverageRequested(request);
	}

	const debit = debitBadDebtFromInsuranceFund(request.shortfall);
	return {
		coveredAmount: debit.coveredAmount,
		uncoveredAmount: debit.uncoveredAmount,
	};
}
