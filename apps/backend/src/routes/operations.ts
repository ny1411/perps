import { operationResponse } from '../utils/operationResponse';
import { Router } from 'express';
import { ENGINE_OPERATIONS_KEY } from 'commons';
import { client } from '../infrastructure/redis/engineQueue/redisClient';
import { authMiddleware } from '../middleware/authMiddleware';
import { verifyAdminAccess } from '../middleware/isAdmin';
import { parseEngineWireReply } from '../infrastructure/redis/engineQueue/parseEngineWireReply';

export const operationsRouter = Router();
operationsRouter.get('/:operationId', authMiddleware, async (req, res, next) => {
	try {
		const raw = await client.hGet(
			ENGINE_OPERATIONS_KEY,
			req.params.operationId as string,
		);
		if (!raw)
			return res
				.status(404)
				.json({ status: 'error', message: 'Operation not found' });
		const operation = JSON.parse(raw);
		const send = () =>
			res.json(
				operation.reply
					? {
							status: 'completed',
							reply: parseEngineWireReply(operation.reply),
							response: operation.command
								? operationResponse(
										operation.command,
										parseEngineWireReply(operation.reply),
									)
								: undefined,
						}
					: {
							status: 'pending',
							message: 'Operation is pending',
							operationId: req.params.operationId,
						},
			);
		if (operation.userId && req.userId === operation.userId) return send();
		res.set('Cache-Control', 'no-store');
		const adminAccess = await verifyAdminAccess(req);
		if (!adminAccess.ok) {
			return res.status(adminAccess.status).json({
				status: 'error',
				message: adminAccess.message,
			});
		}
		req.isAdmin = true;
		return send();
	} catch (error) {
		next(error);
	}
});
