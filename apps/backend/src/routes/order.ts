import { operationResponse } from '../utils/operationResponse';
import { Router, type Request, type Response } from 'express';
import { prisma } from 'db';
import type { CreateOrderCommand } from 'commons';
import { getPrismaErrorDetails } from 'db/handleErrors';

import { authMiddleware } from '../middleware/authMiddleware';
import { sendToEngineQueue } from '../infrastructure/redis/engineQueue/sendToEngineQueue';
import {
	isAtLeastOne,
	isGreaterThanZero,
	isPositiveDecimalString,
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

		return res
			.status(200)
			.json(operationResponse(createOrderCommand, queueLoopbackResponse));
	} catch (e) {
		console.error('Create order failed:', e);
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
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
		return res.status(code ?? 500).json({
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
				message:
					queueLoopbackResponse.message ?? 'Engine rejected the cancellation',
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
		console.error('Cancel order failed:', e);
		return res.status(500).json({
			status: 'error',
			message: 'Engine unavailable',
		});
	}
});

async function handleGetOpenOrders(
	req: Request,
	res: Response,
	marketId?: string,
) {
	const userId = req.userId;
	if (!userId) {
		return res.status(401).json({
			status: 'error',
			message: 'Unauthorized',
		});
	}

	try {
		const queueLoopbackResponse = await sendToEngineQueue({
			messageType: 'get_open_orders',
			userId,
			...(marketId ? { marketId } : {}),
		});

		if (queueLoopbackResponse.status === 'rejected') {
			return res.status(422).json({
				status: 'error',
				message: queueLoopbackResponse.message ?? 'Engine rejected the request',
			});
		}

		if (
			queueLoopbackResponse.status !== 'accepted' ||
			!Array.isArray(queueLoopbackResponse.openOrders)
		) {
			return res.status(502).json({
				status: 'error',
				message: 'Invalid engine response',
			});
		}

		return res.status(200).json({
			status: 'success',
			openOrders: queueLoopbackResponse.openOrders,
		});
	} catch (e) {
		console.error('Fetch open orders failed:', e);
		return res.status(500).json({
			status: 'error',
			message: 'Engine unavailable',
		});
	}
}

ordersRoute.get('/open', authMiddleware, (req, res) =>
	handleGetOpenOrders(req, res),
);

ordersRoute.get('/open/:marketId', authMiddleware, (req, res) => {
	const marketId =
		typeof req.params.marketId === 'string' ? req.params.marketId.trim() : '';
	if (!marketId) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid marketId',
		});
	}

	return handleGetOpenOrders(req, res, marketId);
});

/* later implementation 

ordersRoute.get('/:marketId', (req, res) => {});
*/
