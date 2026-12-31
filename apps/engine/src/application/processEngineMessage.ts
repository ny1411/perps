import type { ToEngine } from 'commons';
import { handleOnramp } from './commands/onramp';
import { handleGetAccount } from './commands/getAccount';
import { handleCreateMarket } from './commands/createMarket';
import { handleCancelOrder } from './commands/cancelOrder';
import { handleCreateOrder } from './commands/createOrder';
import { handleGetPositions } from './commands/getPositions';
import { handleGetOpenOrders } from './commands/getOpenOrders';
import { handleGetInsuranceFund } from './commands/getInsuranceFund';
import { handleGetLiquidations } from './commands/getLiquidations';
import { handleMarketUpdate } from './commands/marketUpdate';

export async function processEngineMessage(
	message: ToEngine & { loopbackId: string },
) {
	console.log('inside process engine');

	switch (message.messageType) {
		case 'create_market':
			return handleCreateMarket(message);

		case 'onramp':
			return handleOnramp(message);

		case 'create_order':
			return handleCreateOrder(message);

		case 'cancel_order':
			return handleCancelOrder(message);

		case 'market_update':
			return handleMarketUpdate(message);

		case 'get_positions':
			return handleGetPositions(message);

		case 'get_open_orders':
			return handleGetOpenOrders(message);

		case 'get_account':
			return handleGetAccount(message);

		case 'get_insurance_fund':
			return handleGetInsuranceFund(message);

		case 'get_liquidations':
			return handleGetLiquidations(message);
	}
}
