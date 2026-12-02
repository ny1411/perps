import type {
	Balance,
	FeeVaultState,
	MatchFill,
	Orderbook,
	Position,
	UserVolumeState,
} from './order.types';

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

export const orderbooks: Orderbook[] = [];
export const balances: Balance = new Map();
export const positions: Map<string, Position> = new Map();
export const fillsByMarket: Map<string, MatchFill[]> = new Map();
export const userVolumes: Map<string, UserVolumeState> = new Map();
export const feeVault: FeeVaultState = createEmptyFeeVault();

export const getPositionKey = (userId: string, marketId: string) =>
	`${userId}:${marketId}`;
