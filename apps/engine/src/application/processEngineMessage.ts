import type { ToEngine } from 'commons';
import { handleOnramp } from './commands/onramp';
import { handleCreateMarket } from './commands/createMarket';
import { handleCancelOrder } from './commands/cancelOrder';
import { handleCreateOrder } from './commands/createOrder';

export async function processEngineMessage(
	message: ToEngine,
	loopbackId: string,
) {
	switch (message.messageType) {
		case 'create_market':
			return handleCreateMarket(message, loopbackId);

		case 'onramp':
			return handleOnramp(message, loopbackId);

		case 'create_order':
			return handleCreateOrder(message, loopbackId);

		case 'cancel_order':
			return handleCancelOrder(message, loopbackId);
	}
}
