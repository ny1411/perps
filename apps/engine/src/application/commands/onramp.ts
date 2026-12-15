import type { ToEngine } from 'commons';
import { Money } from '../../utils/money';
import { balances } from '../../domain/orderbook';
import { publisher } from '../../infrastructure/redis/client';
import { processClientWebSocketBalanceMessage } from '../processClientWebSocketBalanceMessage';

type OnrampMessage = Extract<ToEngine, { messageType: 'onramp' }> & {
	loopbackId: string;
};

export async function handleOnramp(message: OnrampMessage) {
	const existingBalance = balances.get(message.userId);
	let targetBalance = existingBalance;

	if (existingBalance) {
		if (message.depositAmount !== undefined) {
			if (
				typeof message.depositAmount !== 'string' ||
				!/^\d+(\.\d+)?$/.test(message.depositAmount) ||
				!new Money(message.depositAmount).gt(0)
			) {
				await publisher.xAdd('to-backend', '*', {
					loopbackId: message.loopbackId,
					status: 'rejected',
					message: 'Invalid deposit amount',
				});

				return;
			}

			// deposit delta on top of live balance to preserve settled PnL and fees
			existingBalance.available = new Money(existingBalance.available)
				.plus(message.depositAmount)
				.toFixed();
		}
		// for newer users, create live engine balance
	} else {
		targetBalance = {
			available: message.amount,
			locked: '0',
		};
		balances.set(message.userId, targetBalance);
	}

	const totalBalance = new Money(targetBalance!.available)
		.plus(targetBalance!.locked)
		.toFixed();

	await publisher.xAdd('to-backend', '*', {
		loopbackId: message.loopbackId,
		status: 'accepted',
		balanceUpdates: JSON.stringify({ [message.userId]: totalBalance }),
	});

	await processClientWebSocketBalanceMessage(message.userId);
}
