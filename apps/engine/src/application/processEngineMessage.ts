import type { ToEngine } from 'commons';
import { handleOnramp } from './commands/onramp';
import { handleCreateMarket } from './commands/createMarket';
import { handleCancelOrder } from './commands/cancelOrder';
import { handleCreateOrder } from './commands/createOrder';
import { handleMarketUpdate } from './commands/marketUpdate';

export async function processEngineMessage(
	message: ToEngine & { loopbackId: string },
) {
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
	}
}
