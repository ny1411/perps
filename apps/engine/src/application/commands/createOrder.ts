import type { ToEngine } from 'commons';

import { Money } from '../../utils/money';
import { rejectOrder } from '../../utils/rejectOrder';
import type { MatchFill, OpenOrder } from '../../domain/order.types';
import { balances, orderbooks } from '../../domain/orderbook';
import { publisher } from '../../infrastructure/redis/client';
import { matchLimitOrder, matchMarketOrder } from '../../domain/matching';

type createOrderMessage = Extract<ToEngine, { messageType: 'create_order' }> & {
	loopbackId: string;
};

export async function handleCreateOrder(message: createOrderMessage) {
	console.log('Engine is creating order');
	const { loopbackId } = message;

	const positiveDecimalCheck = (value: unknown): value is string =>
		typeof value === 'string' &&
		/^\d+(\.\d+)?$/.test(value) &&
		new Money(value).gt(0);

	// find the orderbook from a specific market
	const orderbook = orderbooks.find(
		(book) => book.marketId === message.marketId,
	);

	if (!orderbook) {
		await rejectOrder('Market not found in engine', loopbackId);
		return;
	}

	switch (message.type) {
		case 'limit': {
			console.log('Inside limit order');
			if (
				message.type !== 'limit' ||
				(message.side !== 'buy' && message.side !== 'sell') ||
				!positiveDecimalCheck(message.price) ||
				!positiveDecimalCheck(message.qty) ||
				!positiveDecimalCheck(message.leverage) ||
				new Money(message.leverage).lt(1) || // check leverage < 1
				(message.time_in_force !== 'gtc' &&
					message.time_in_force !== 'ioc' &&
					message.time_in_force !== 'fok')
			) {
				await rejectOrder('Enter valid details', loopbackId);
				return;
			}

			// calculate initial margin = price * qty / leverage (using decimal.js)
			const initialMargin = new Money(message.price)
				.times(message.qty)
				.div(message.leverage);

			const balance = balances.get(message.userId);
			if (!balance || new Money(balance.available).lt(initialMargin)) {
				await rejectOrder('Insufficient available balance', loopbackId);
				return;
			}

			console.log('Sufficient balance');

			const incoming: OpenOrder = {
				userId: message.userId,
				originalOrderId: message.orderId,
				qty: new Money(message.qty).toFixed(),
				filledQty: '0',
				initialMargin: initialMargin.toFixed(),
			};

			// Reserve once, before matching. Makers already reserved their margin.
			balance.available = new Money(balance.available)
				.minus(initialMargin)
				.toFixed();

			balance.locked = new Money(balance.locked).plus(initialMargin).toFixed();

			console.log('Started orders matchmaking');

			const result: {
				error?: string;
				orderId: string;
				status: string;
				filledQty: string;
				remainingQty: string;
				fills?: MatchFill[];
			} = await matchLimitOrder(
				orderbook,
				message.side,
				new Money(message.price).toFixed(),
				incoming,
				message.time_in_force,
			);

			const remainingQty = new Money(message.qty).minus(result.filledQty);
			if (message.time_in_force === 'ioc' && remainingQty.gt(0)) {
				const remainingMargin = remainingQty
					.times(message.price)
					.div(message.leverage);

				balance.locked = new Money(balance.locked)
					.minus(remainingMargin)
					.toFixed();
				balance.available = new Money(balance.available)
					.plus(remainingMargin)
					.toFixed();
			}

			console.log('Order status:', result.status);

			await publisher.xAdd('to-backend', '*', {
				loopbackId: loopbackId,
				status: 'accepted',
				orderId: message.orderId,
				initialMargin: initialMargin.toFixed(),
				result: JSON.stringify(result),
			});

			break;
		}

		case 'market': {
			console.log('Inside market order');

			if (
				message.type !== 'market' ||
				(message.side !== 'buy' && message.side !== 'sell') ||
				!positiveDecimalCheck(message.qty) ||
				!positiveDecimalCheck(message.leverage) ||
				new Money(message.leverage).lt(1) || // check leverage < 1
				(message.time_in_force !== 'ioc' && message.time_in_force !== 'fok')
			) {
				await rejectOrder('Enter valid details', loopbackId);
				return;
			}

			const balance = balances.get(message.userId);
			if (!balance || new Money(balance.available).lte(0)) {
				await rejectOrder('User balance not available', loopbackId);
				return;
			}

			const incoming: OpenOrder = {
				userId: message.userId,
				originalOrderId: message.orderId,
				qty: new Money(message.qty).toFixed(),
				filledQty: '0',
				leverage: message.leverage,
			};

			console.log('Started orders matchmaking');

			const result: {
				error?: string;
				orderId: string;
				status: string;
				filledQty: string;
				remainingQty: string;
				fills?: MatchFill[];
				initialMargin?: string;
			} = await matchMarketOrder(
				orderbook,
				message.side,
				incoming,
				balance,
				message.leverage,
				message.time_in_force,
			);

			if ('error' in result) {
				await rejectOrder(result.error!, loopbackId);
				return;
			}

			console.log('Order status:', result.status);

			if (
				!result ||
				typeof result.status !== 'string' ||
				typeof result.initialMargin !== 'string'
			) {
				await rejectOrder(
					'Engine failed to produce a valid market-order result',
					loopbackId,
				);
				return;
			}

			await publisher.xAdd('to-backend', '*', {
				loopbackId: loopbackId,
				status: 'accepted',
				orderId: message.orderId,
				initialMargin: result.initialMargin,
				result: JSON.stringify(result),
			});
			break;
		}

		default: {
			await rejectOrder('Unsupported order type', loopbackId);
			break;
		}
	}
}
