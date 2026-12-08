import { respondIfOperationPending } from '../infrastructure/redis/engineQueue/operationPending';
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../middleware/authMiddleware';
import { sendToEngineQueue } from '../infrastructure/redis/engineQueue/sendToEngineQueue';

export const positionsRouter = Router();

async function handleGetOpenPositions(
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
			messageType: 'get_positions',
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
			!Array.isArray(queueLoopbackResponse.positions)
		) {
			return res.status(502).json({
				status: 'error',
				message: 'Invalid engine response',
			});
		}

		return res.status(200).json({
			status: 'success',
			positions: queueLoopbackResponse.positions,
		});
	} catch (e) {
		if (respondIfOperationPending(res, e)) return;
		return res.status(500).json({
			status: 'error',
			message: 'Engine unavailable',
			error: e instanceof Error ? e.message : e,
		});
	}
}

positionsRouter.get('/open', authMiddleware, (req, res) =>
	handleGetOpenPositions(req, res),
);

positionsRouter.get('/open/:marketId', authMiddleware, (req, res) => {
	const marketId =
		typeof req.params.marketId === 'string' ? req.params.marketId.trim() : '';
	if (!marketId) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid marketId',
		});
	}

	return handleGetOpenPositions(req, res, marketId);
});

/* later implementation

positionsRouter.get('/closed/:marketId', (req, res) => {});
*/
