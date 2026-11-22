import { Router } from 'express';
import { prisma } from 'db';
import type { CreateOrderCommand } from 'commons';
import { getPrismaErrorDetails } from 'db/handleErrors';

import { authMiddleware } from '../middleware/authMiddleware';
import { sendToEngineQueue } from '../infrastructure/redis/engineQueue/sendToEngineQueue';
import {
	differenceOf,
	isAtLeastOne,
	isGreaterThanZero,
	isLessThan,
	isPositiveDecimalString,
	isZero,
} from '../utils/money';

export const ordersRoute = Router();

ordersRoute.post('/', authMiddleware, async (req, res) => {
	try {
		const userId: string = req.userId!;
		if (!userId) {
			return res.status(400).json({
				status: 'error',
				message: 'Unauthorized access',
			});
		}

		const { marketId, orderType, price, side, qty, leverage } = req.body;
		const time_in_force =
			req.body.time_in_force ?? (orderType === 'limit' ? 'gtc' : 'ioc');
		if (
			!marketId ||
			typeof marketId !== 'string' ||
			!orderType ||
			(orderType !== 'limit' && orderType !== 'market') ||
			(orderType === 'limit' &&
				time_in_force !== 'gtc' &&
				time_in_force !== 'ioc' &&
				time_in_force !== 'fok') ||
			!side ||
			(orderType === 'market' &&
				time_in_force !== 'ioc' &&
				time_in_force !== 'fok') ||
			(side !== 'buy' && side !== 'sell') ||
			!isPositiveDecimalString(qty) ||
			!isGreaterThanZero(qty) ||
			!isPositiveDecimalString(leverage) ||
			!isAtLeastOne(leverage)
		) {
			return res.status(400).json({
				status: 'error',
				message: 'Enter complete details',
			});
		}

		if (
			orderType === 'limit' &&
			(!isPositiveDecimalString(price) || !isGreaterThanZero(price))
		) {
			return res.status(400).json({
				status: 'error',
				message: 'Limit orders must have positive decimal price',
			});
		}

		const orderId: string = 'order-' + Math.random();
		const commonCreateOrder = {
			messageType: 'create_order' as const,
			userId,
			orderId,
			marketId,
			side,
			time_in_force,
			qty,
			leverage,
		};
		const createOrderCommand: CreateOrderCommand =
			orderType === 'limit'
				? { ...commonCreateOrder, type: 'limit', price }
				: { ...commonCreateOrder, type: 'market' };

		const queueLoopbackResponse = await sendToEngineQueue(createOrderCommand);

		if (queueLoopbackResponse.status === 'rejected') {
			return res.status(422).json({
				status: 'error',
				message: queueLoopbackResponse.message ?? 'Engine rejected the order',
			});
		}

		if (
			queueLoopbackResponse.status !== 'accepted' ||
			!queueLoopbackResponse.result ||
			queueLoopbackResponse.orderId !== orderId ||
			typeof queueLoopbackResponse.initialMargin !== 'string'
		) {
			return res.status(502).json({
				status: 'error',
				message: 'Invalid order response from engine',
			});
		}

		const remainingQty = differenceOf(
			qty,
			queueLoopbackResponse.result.filledQty,
		);
		if (
			isLessThan(queueLoopbackResponse.result.filledQty, qty) &&
			!isZero(queueLoopbackResponse.result.filledQty)
		) {
			return res.status(200).json({
				status: 'success',
				message: 'Order accepted, but not filled completely',
				orderId: orderId,
				initialMargin: queueLoopbackResponse.initialMargin,
				remainingQty: remainingQty,
			});
		}

		if (isZero(queueLoopbackResponse.result.filledQty)) {
			return res.status(200).json({
				status: 'success',
				message: 'Order did not complete',
				orderId: orderId,
				initialMargin: queueLoopbackResponse.initialMargin,
			});
		}
		return res.status(200).json({
			status: 'success',
			message: 'Order filled completely',
			orderId: orderId,
			initialMargin: queueLoopbackResponse.initialMargin,
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
			error: e,
		});
	}
});

ordersRoute.delete('/', authMiddleware, async (req, res) => {
	const userId = req.userId;
	if (!userId) {
		return res.status(400).json({
			status: 'error',
			message: 'Unauthorized access',
		});
	}

	try {
		const userData = await prisma.user.findFirst({ where: { id: userId } });
		if (!userData) {
			return res.status(401).json({
				status: 'error',
				message: 'User not found',
			});
		}
	} catch (e) {
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message: message,
		});
	}

	const { marketId, orderId } = req.body;
	if (
		!marketId ||
		typeof marketId !== 'string' ||
		!orderId ||
		typeof orderId !== 'string' ||
		!orderId.includes('order-')
	) {
		return res.status(400).json({
			status: 'error',
			message: 'Enter complete details',
		});
	}

	try {
		const queueLoopbackResponse = await sendToEngineQueue({
			messageType: 'cancel_order',
			marketId: marketId,
			orderId: orderId,
			userId: userId,
		});
		if (queueLoopbackResponse.status === 'rejected') {
			return res.status(422).json({
				status: 'error',
				message: queueLoopbackResponse.message ?? 'Engine rejected the deposit',
			});
		}
		if (queueLoopbackResponse.status !== 'accepted') {
			return res.status(502).json({
				status: 'error',
				message: 'Invalid engine response',
			});
		}
		return res.status(200).json({
			status: 'success',
			message: 'Order deleted successfully',
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Engine unavailable',
			error: e,
		});
	}
});

/* later implementation 

ordersRoute.get('/open/:marketId', (req, res) => {});
ordersRoute.get('/:marketId', (req, res) => {});
*/
