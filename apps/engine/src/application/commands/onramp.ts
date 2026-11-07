import Decimal from 'decimal.js';
import type { ToEngine } from 'commons';

import { Money } from '../../utils/money';
import { balances } from '../../domain/orderbook';
import { publisher } from '../../infrastructure/redis/client';

type OnrampMessage = Extract<ToEngine, { messageType: 'onramp' }>;

export async function handleOnramp(message: OnrampMessage, loopbackId: string) {
	const balance = balances.get(message.userId);

	if (balance) {
		// Onramp sends the new total, which includes funds already locked.
		balance.available = new Money(message.amount)
			.minus(balance.locked)
			.toFixed();
	} else {
		balances.set(message.userId, {
			available: message.amount,
			locked: '0',
		});
	}

	await publisher.xAdd('to-backend', '*', {
		loopbackId: loopbackId,
		status: 'accepted',
	});
}
