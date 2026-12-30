import { Router, type Response } from 'express';
import { prisma, Prisma } from 'db';
import { getPrismaErrorDetails } from 'db/handleErrors';
import {
	isSupportedCandleTimeframe,
	type CandleTimeframe,
} from 'db/marketHistory';
import {
	fetchPublicMarketCandles,
	fetchPublicMarketTrades,
} from '../services/marketData.service';

export const marketsHistoryRouter = Router();

function parseBoundedPositiveInt(
	raw: unknown,
	defaultValue: number,
	maxValue: number,
): number | null {
	if (raw === undefined) return defaultValue;
	if (typeof raw !== 'string' || !raw.trim()) return null;
	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed <= 0) return null;
	return Math.min(parsed, maxValue);
}

function parseOptionalTimestamp(raw: unknown): Date | undefined | null {
	if (raw === undefined) return undefined;
	if (typeof raw !== 'string' || !raw.trim()) return null;
	const trimmed = raw.trim();
	const numeric = Number(trimmed);
	if (Number.isFinite(numeric) && numeric > 0) {
		const ms = numeric < 10_000_000_000 ? numeric * 1000 : numeric;
		const d = new Date(ms);
		return Number.isNaN(d.getTime()) ? null : d;
	}
	const parsed = Date.parse(trimmed);
	if (!Number.isFinite(parsed)) return null;
	return new Date(parsed);
}

async function resolveMarketId(rawMarketId: string): Promise<string | null> {
	if (typeof prisma.market?.findFirst !== 'function') {
		return rawMarketId;
	}
	const market = await prisma.market.findFirst({
		where: {
			OR: [{ id: rawMarketId }, { slug: rawMarketId }],
		},
		select: { id: true },
	});
	return market?.id ?? null;
}

function sendMarketQueryError(res: Response, logLabel: string, error: unknown) {
	if (
		typeof Prisma?.PrismaClientKnownRequestError === 'function' &&
		error instanceof Prisma.PrismaClientKnownRequestError
	) {
		const { code, message } = getPrismaErrorDetails(error);
		return res.status(code ?? 500).json({ status: 'error', message });
	}
	console.error(`${logLabel} failed:`, error);
	return res.status(500).json({
		status: 'error',
		message: 'Internal server error',
	});
}

marketsHistoryRouter.get('/:marketId/trades', async (req, res) => {
	const rawMarketId =
		typeof req.params.marketId === 'string' ? req.params.marketId.trim() : '';
	if (!rawMarketId) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid marketId',
		});
	}

	const limit = parseBoundedPositiveInt(req.query.limit, 50, 200);
	if (limit === null) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid limit parameter',
		});
	}

	try {
		const marketId = await resolveMarketId(rawMarketId);
		if (!marketId) {
			return res.status(404).json({
				status: 'error',
				message: 'Market not found',
			});
		}

		const trades = await fetchPublicMarketTrades(prisma, { marketId, limit });
		return res.status(200).json({
			status: 'success',
			trades,
		});
	} catch (error) {
		return sendMarketQueryError(res, 'Fetch market trades', error);
	}
});

marketsHistoryRouter.get('/:marketId/candles', async (req, res) => {
	const rawMarketId =
		typeof req.params.marketId === 'string' ? req.params.marketId.trim() : '';
	if (!rawMarketId) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid marketId',
		});
	}

	const rawTimeframe = req.query.timeframe ?? '1m';
	if (!isSupportedCandleTimeframe(rawTimeframe)) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid timeframe parameter',
		});
	}
	const timeframe: CandleTimeframe = rawTimeframe;

	const limit = parseBoundedPositiveInt(req.query.limit, 300, 1000);
	if (limit === null) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid limit parameter',
		});
	}

	const from = parseOptionalTimestamp(req.query.from);
	if (from === null) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid from timestamp',
		});
	}

	const to = parseOptionalTimestamp(req.query.to);
	if (to === null) {
		return res.status(400).json({
			status: 'error',
			message: 'Invalid to timestamp',
		});
	}

	if (from && to && from.getTime() > to.getTime()) {
		return res.status(400).json({
			status: 'error',
			message: 'from timestamp must be before to timestamp',
		});
	}

	try {
		const marketId = await resolveMarketId(rawMarketId);
		if (!marketId) {
			return res.status(404).json({
				status: 'error',
				message: 'Market not found',
			});
		}

		const candles = await fetchPublicMarketCandles(prisma, {
			marketId,
			timeframe,
			from,
			to,
			limit,
		});
		return res.status(200).json({
			status: 'success',
			timeframe,
			candles,
		});
	} catch (error) {
		return sendMarketQueryError(res, 'Fetch market candles', error);
	}
});
