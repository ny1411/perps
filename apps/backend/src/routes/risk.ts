import { Router } from 'express';
import { authMiddleware } from '../middleware/authMiddleware';
import {
	fetchInsuranceFundState,
	fetchUserLiquidations,
} from '../services/liquidationCheck.service';

export const riskRouter = Router();

riskRouter.get('/insurance-fund', async (_req, res) => {
	try {
		const insuranceFund = await fetchInsuranceFundState();
		return res.status(200).json({
			status: 'success',
			insuranceFund,
		});
	} catch (e) {
		console.error('Risk route engine error:', e);
		return res.status(502).json({
			status: 'error',
			message: 'Engine unavailable',
		});
	}
});

riskRouter.get('/liquidations', authMiddleware, async (req, res) => {
	const userId = req.userId;
	if (!userId) {
		return res.status(401).json({
			status: 'error',
			message: 'Unauthorized',
		});
	}

	const marketId =
		typeof req.query.marketId === 'string' && req.query.marketId.trim()
			? req.query.marketId.trim()
			: undefined;
	const rawLimit =
		typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
	const limit =
		rawLimit !== undefined && Number.isFinite(rawLimit) && rawLimit > 0
			? Math.floor(rawLimit)
			: undefined;

	try {
		const liquidations = await fetchUserLiquidations({
			userId,
			marketId,
			limit,
		});
		return res.status(200).json({
			status: 'success',
			liquidations,
		});
	} catch (e) {
		console.error('Risk route engine error:', e);
		return res.status(502).json({
			status: 'error',
			message: 'Engine unavailable',
		});
	}
});
