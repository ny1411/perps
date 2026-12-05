import Decimal from 'decimal.js';
import type { InsuranceFundSnapshot, LiquidationRecord } from 'commons';
import { sendToEngineQueue } from '../infrastructure/redis/engineQueue/sendToEngineQueue';

const RiskDecimal = Decimal.clone({ precision: 40 });
export const FIXED_MAX_LEVERAGE = 50;

export function calculateHyperliquidLiquidationPrice(params: {
	side: 'long' | 'short';
	qty: string;
	entryPrice: string;
	isolatedMargin: string;
	markPrice: string;
	maxLeverage?: number;
}): {
	liquidationPrice: string;
	bankruptcyPrice: string;
	maintenanceMargin: string;
	marginAvailable: string;
	isLiquidatable: boolean;
} {
	const sideNum = params.side === 'long' ? 1 : -1;
	const qty = new RiskDecimal(params.qty);
	const entry = new RiskDecimal(params.entryPrice);
	const margin = new RiskDecimal(params.isolatedMargin);
	const mark = new RiskDecimal(params.markPrice);
	const maxLev = params.maxLeverage ?? FIXED_MAX_LEVERAGE;
	const l = new RiskDecimal(1).div(new RiskDecimal(maxLev).times(2));

	const uPnl = (
		params.side === 'long' ? mark.minus(entry) : entry.minus(mark)
	).times(qty);
	const accountValue = margin.plus(uPnl);
	const maintenanceMargin = qty.times(mark).times(l);
	const marginAvailable = accountValue.minus(maintenanceMargin);

	const denom = qty.times(new RiskDecimal(1).minus(l.times(sideNum)));
	const rawLiq = denom.gt(0)
		? mark.minus(marginAvailable.times(sideNum).div(denom))
		: new RiskDecimal(0);
	const roundedLiq =
		params.side === 'long'
			? rawLiq.toDecimalPlaces(20, RiskDecimal.ROUND_FLOOR)
			: rawLiq.toDecimalPlaces(20, RiskDecimal.ROUND_CEIL);
	const liquidationPrice = RiskDecimal.max(new RiskDecimal(0), roundedLiq);
	const bankruptcyPrice = RiskDecimal.max(
		new RiskDecimal(0),
		entry.minus(margin.times(sideNum).div(qty)),
	);

	return {
		liquidationPrice: liquidationPrice.toFixed(),
		bankruptcyPrice: bankruptcyPrice.toFixed(),
		maintenanceMargin: maintenanceMargin.toFixed(),
		marginAvailable: marginAvailable.toFixed(),
		isLiquidatable: marginAvailable.lte(0),
	};
}

export async function fetchInsuranceFundState(): Promise<InsuranceFundSnapshot> {
	const reply = await sendToEngineQueue({
		messageType: 'get_insurance_fund',
	});
	if (reply.status !== 'accepted' || !reply.insuranceFund) {
		throw new Error(reply.message ?? 'Invalid insurance fund response from engine');
	}
	return reply.insuranceFund;
}

export async function fetchUserLiquidations(params: {
	userId: string;
	marketId?: string;
	limit?: number;
}): Promise<LiquidationRecord[]> {
	const reply = await sendToEngineQueue({
		messageType: 'get_liquidations',
		userId: params.userId,
		...(params.marketId ? { marketId: params.marketId } : {}),
		...(params.limit !== undefined ? { limit: params.limit } : {}),
	});
	if (reply.status !== 'accepted' || !Array.isArray(reply.liquidations)) {
		throw new Error(reply.message ?? 'Invalid liquidation history response from engine');
	}
	return reply.liquidations;
}
