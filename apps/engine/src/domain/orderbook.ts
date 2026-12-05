import { DEFAULT_INSURANCE_ADL_THRESHOLD_RATIO, type LiquidationRecord } from 'commons';
import type {
	Balance,
	FeeVaultState,
	InsuranceFundState,
	MatchFill,
	Orderbook,
	Position,
	UserVolumeState,
} from './order.types';

export const INSURANCE_FUND_USER_ID = '__INSURANCE_FUND__';

export function createEmptyFeeVault(): FeeVaultState {
	return {
		totalBalance: '0',
		totalTradingFees: '0',
		totalMakerFees: '0',
		totalTakerFees: '0',
		totalFundingFees: '0',
		totalLiquidationFees: '0',
		byMarket: {},
	};
}

export function createEmptyInsuranceFund(): InsuranceFundState {
	return {
		balance: '0',
		highWaterMark: '0',
		adlThresholdRatio: DEFAULT_INSURANCE_ADL_THRESHOLD_RATIO,
		totalTradingFeeInflows: '0',
		totalLiquidationFees: '0',
		totalBankruptcySurpluses: '0',
		totalBadDebtPaid: '0',
		totalAdlOffset: '0',
		adlTriggerCount: 0,
		liquidationCount: 0,
	};
}

export const orderbooks: Orderbook[] = [];
export const balances: Balance = new Map();
export const positions: Map<string, Position> = new Map();
export const fillsByMarket: Map<string, MatchFill[]> = new Map();
export const userVolumes: Map<string, UserVolumeState> = new Map();
export const feeVault: FeeVaultState = createEmptyFeeVault();
export const insuranceFund: InsuranceFundState = createEmptyInsuranceFund();
export const liquidationHistory: LiquidationRecord[] = [];

export const getPositionKey = (userId: string, marketId: string) =>
	`${userId}:${marketId}`;
