import type { ToEngine } from 'commons';
import { handleOnramp } from './commands/onramp';
import { handleGetAccount } from './commands/getAccount';
import { handleCreateMarket } from './commands/createMarket';
import { handleCancelOrder } from './commands/cancelOrder';
import { handleCreateOrder } from './commands/createOrder';
import { handleGetPositions } from './commands/getPositions';
import { handleGetInsuranceFund } from './commands/getInsuranceFund';
import { handleGetLiquidations } from './commands/getLiquidations';
import { handleMarketUpdate } from './commands/marketUpdate';

export async function processEngineMessage(
	message: ToEngine & { loopbackId: string },
	options?: { isReplay?: boolean },
) {
	console.log('inside process engine');

	switch (message.messageType) {
		case 'create_market':
			return handleCreateMarket(message, options);

		case 'onramp':
			return handleOnramp(message, options);

		case 'create_order':
			return handleCreateOrder(message, options);

		case 'cancel_order':
			return handleCancelOrder(message, options);

		case 'market_update':
			return handleMarketUpdate(message, options);

		case 'get_positions':
			return handleGetPositions(message, options);

		case 'get_account':
			return handleGetAccount(message, options);

		case 'get_insurance_fund':
			return handleGetInsuranceFund(message, options);

		case 'get_liquidations':
			return handleGetLiquidations(message, options);
	}
}
