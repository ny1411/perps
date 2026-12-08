import { operationResponse } from '../utils/operationResponse';
import { Router } from 'express';
import { ENGINE_OPERATIONS_KEY } from 'commons';
import { client } from '../infrastructure/redis/engineQueue/redisClient';
import { authMiddleware } from '../middleware/authMiddleware';
import { parseEngineWireReply } from '../infrastructure/redis/engineQueue/parseEngineWireReply';

export const operationsRouter = Router();
operationsRouter.get('/:operationId', async (req, res, next) => {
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
		if (
			process.env.ADMIN_SECRET &&
			req.headers.token === process.env.ADMIN_SECRET
		)
			return send();
		if (operation.userId) {
			return authMiddleware(req, res, () => {
				if (req.userId !== operation.userId) {
					return res
						.status(403)
						.json({ status: 'error', message: 'Forbidden' });
				}
				return send();
			});
		}
		if (
			!process.env.ADMIN_SECRET ||
			req.headers.token !== process.env.ADMIN_SECRET
		) {
			return res.status(401).json({ status: 'error', message: 'Unauthorized' });
		}
		return send();
	} catch (error) {
		next(error);
	}
});
