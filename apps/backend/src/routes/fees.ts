import { Router } from 'express';
import {
	DEFAULT_FEE_TIERS,
	DEFAULT_FUNDING_FEE_RATE,
	DEFAULT_LIQUIDATION_FEE_RATE,
	VOLUME_WINDOW_DAYS,
	type FeeScheduleResponse,
} from 'commons';
import { authMiddleware } from '../middleware/authMiddleware';
import { sendToEngineQueue } from '../infrastructure/redis/engineQueue/sendToEngineQueue';

export const feesRouter = Router();

feesRouter.get('/schedule', (_req, res) => {
	const schedule: FeeScheduleResponse = {
		volumeWindowDays: VOLUME_WINDOW_DAYS,
		fundingFeeRate:
			process.env.FUNDING_FEE_RATE?.trim() || DEFAULT_FUNDING_FEE_RATE,
		liquidationFeeRate:
			process.env.LIQUIDATION_FEE_RATE?.trim() || DEFAULT_LIQUIDATION_FEE_RATE,
		liquidationImplemented: false,
		tiers: DEFAULT_FEE_TIERS.map((tier) => ({ ...tier })),
	};

	return res.status(200).json({
		status: 'success',
		schedule,
	});
});

feesRouter.get('/me', authMiddleware, async (req, res) => {
	const userId = req.userId;
	if (!userId) {
		return res.status(401).json({
			status: 'error',
			message: 'Unauthorized',
		});
	}

	try {
		const queueLoopbackResponse = await sendToEngineQueue({
			messageType: 'get_user_fees',
			userId,
		});

		if (queueLoopbackResponse.status === 'rejected') {
			return res.status(422).json({
				status: 'error',
				message: queueLoopbackResponse.message ?? 'Engine rejected the request',
			});
		}

		if (
			queueLoopbackResponse.status !== 'accepted' ||
			!queueLoopbackResponse.feeProfile
		) {
			return res.status(502).json({
				status: 'error',
				message: 'Invalid engine response',
			});
		}

		return res.status(200).json({
			status: 'success',
			feeProfile: queueLoopbackResponse.feeProfile,
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Engine unavailable',
			error: e instanceof Error ? e.message : e,
		});
	}
});
