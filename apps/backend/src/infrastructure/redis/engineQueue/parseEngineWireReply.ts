import type {
	AccountSnapshot,
	EngineOpenOrder,
	EngineReply,
	EnginePosition,
	InsuranceFundSnapshot,
	LiquidationRecord,
	Result,
} from 'commons';

export type EngineWireReply = Omit<
	EngineReply,
	| 'result'
	| 'balanceUpdates'
	| 'positions'
	| 'openOrders'
	| 'insuranceFund'
	| 'liquidations'
	| 'account'
> & {
	account?: string;
	result?: string;
	balanceUpdates?: string;
	positions?: string;
	openOrders?: string;
	insuranceFund?: string;
	liquidations?: string;
};

export function parseEngineWireReply(rawMessage: EngineWireReply): EngineReply {
	return {
		...rawMessage,
		account: rawMessage.account
			? (JSON.parse(rawMessage.account) as AccountSnapshot)
			: undefined,
		result: rawMessage.result
			? (JSON.parse(rawMessage.result) as Result)
			: undefined,
		balanceUpdates: rawMessage.balanceUpdates
			? (JSON.parse(rawMessage.balanceUpdates) as Record<string, string>)
			: undefined,
		positions: rawMessage.positions
			? (JSON.parse(rawMessage.positions) as EnginePosition[])
			: undefined,
		openOrders: rawMessage.openOrders
			? (JSON.parse(rawMessage.openOrders) as EngineOpenOrder[])
			: undefined,
		insuranceFund: rawMessage.insuranceFund
			? (JSON.parse(rawMessage.insuranceFund) as InsuranceFundSnapshot)
			: undefined,
		liquidations: rawMessage.liquidations
			? (JSON.parse(rawMessage.liquidations) as LiquidationRecord[])
			: undefined,
	};
}
