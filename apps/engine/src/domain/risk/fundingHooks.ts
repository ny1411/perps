import { Money } from '../../utils/money';
import { getFeeConfig } from '../fees';
import type { Orderbook, Position } from '../order.types';

/**
 * Planned liquidation clearance fee rate (default 1.0% / 0.01 per fill).
 * Liquidation execution is not yet implemented; this helper exposes the
 * configured fee rate for future liquidation & insurance fund integration.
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
 * Defined extension point for liquidating a position when neither available balance
 * nor position margin can sustain required funding obligations.
 */
export function requestPositionLiquidation(
	request: LiquidationRequest,
): LiquidationResult {
	if (defaultHandlers.onLiquidationRequested) {
		return defaultHandlers.onLiquidationRequested(request);
	}

	if (!request.isReplay) {
		console.warn('Liquidation requested (stub — not yet implemented)', {
			marketId: request.orderbook.marketId,
			symbol: request.orderbook.symbol,
			userId: request.position.userId,
			side: request.position.side,
			qty: request.position.qty,
			remainingMargin: request.remainingMargin.toFixed(),
			shortfall: request.shortfall.toFixed(),
			reason: request.reason,
			timestampMs: request.timestampMs,
		});
	}

	return { queued: false, liquidated: false };
}

/**
 * Defined extension point for covering unpaid funding shortfalls via an insurance fund.
 * Currently acts as a zero-coverage stub since the insurance fund is not yet implemented.
 */
export function requestInsuranceFundCoverage(
	request: InsuranceFundCoverageRequest,
): InsuranceFundCoverageResult {
	if (defaultHandlers.onInsuranceCoverageRequested) {
		return defaultHandlers.onInsuranceCoverageRequested(request);
	}

	if (!request.isReplay) {
		console.warn(
			'Insurance fund coverage requested (stub — not yet implemented)',
			{
				marketId: request.marketId,
				symbol: request.symbol,
				userId: request.userId,
				shortfall: request.shortfall.toFixed(),
				timestampMs: request.timestampMs,
			},
		);
	}

	return {
		coveredAmount: new Money(0),
		uncoveredAmount: request.shortfall,
	};
}
