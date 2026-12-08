import { respondIfOperationPending } from '../infrastructure/redis/engineQueue/operationPending';
import { validateMarketFeeds, type MarketFeedConfig } from 'commons';
import { prisma } from 'db';
import { Router } from 'express';

import { getPrismaErrorDetails } from 'db/handleErrors';
import { sendToEngineQueue } from '../infrastructure/redis/engineQueue/sendToEngineQueue';

export const adminRoute = Router();

function parseStoredMarketFeeds(
	feeds: Array<{
		exchange: string;
		weight: number;
		httpsURL: string;
		wssURL: string;
	}>,
): { ok: true; feeds: MarketFeedConfig[] } | { ok: false; error: string } {
	return validateMarketFeeds(
		feeds.map((feed) => ({
			exchange: feed.exchange,
			weight: feed.weight,
			httpsURL: feed.httpsURL,
			wssURL: feed.wssURL,
		})),
	);
}

adminRoute.post('/market', async (req, res) => {
	const { slug, symbol, imageUrl, feeds } = req.body ?? {};
	if (
		typeof slug !== 'string' ||
		!slug.trim() ||
		typeof symbol !== 'string' ||
		!symbol.trim() ||
		typeof imageUrl !== 'string' ||
		!imageUrl.trim() ||
		!URL.canParse(imageUrl.trim())
	) {
		return res.status(400).json({
			status: 'error',
			message: 'Enter valid details',
		});
	}

	const url = new URL(imageUrl.trim());
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		return res.status(400).json({
			status: 'error',
			message: 'Image URL must use HTTP or HTTPS',
		});
	}

	const feedValidation = validateMarketFeeds(feeds);
	if (!feedValidation.ok) {
		return res.status(400).json({
			status: 'error',
			message: feedValidation.error,
		});
	}

	const token = req.headers.token;

	if (!process.env.ADMIN_SECRET) {
		return res.status(500).json({
			status: 'error',
			message: 'Admin secret not available in server',
		});
	}

	if (typeof token !== 'string' || token !== process.env.ADMIN_SECRET) {
		return res.status(401).json({
			status: 'error',
			message: 'Invalid token',
		});
	}

	try {
		const response = await prisma.market.create({
			data: {
				slug: slug.trim(),
				symbol: symbol.trim(),
				imageUrl: url.toString(),
				feeds: {
					create: feedValidation.feeds.map((feed) => ({
						exchange: feed.exchange,
						weight: feed.weight,
						wssURL: feed.wssURL,
						httpsURL: feed.httpsURL,
					})),
				},
			},
			include: { feeds: true },
		});

		// Catalog metadata is a draft until engine initialization is accepted.
		const marketId = response.id;

		try {
			const queueLoopbackResponse = await sendToEngineQueue({
				messageType: 'create_market',
				marketId,
				symbol: response.symbol,
				feeds: feedValidation.feeds,
			});

			if (queueLoopbackResponse.status !== 'accepted') {
				return res
					.status(queueLoopbackResponse.status === 'rejected' ? 422 : 502)
					.json({
						status: 'error',
						message:
							queueLoopbackResponse.message ??
							'Engine did not confirm market initialization',
						marketId,
					});
			}
		} catch (e) {
			if (respondIfOperationPending(res, e)) return;
			return res.status(503).json({
				status: 'error',
				message: 'Initialization unconfirmed. Retry using the below market ID',
				marketId,
			});
		}

		return res.status(201).json({
			status: 'success',
			message: 'Market created successfully',
			marketId,
		});
	} catch (e) {
		if (respondIfOperationPending(res, e)) return;
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message,
		});
	}
});

adminRoute.post('/market/:marketId/retry', async (req, res) => {
	const secret = process.env.ADMIN_SECRET;
	const token = req.headers.token;

	if (!secret) {
		return res.status(500).json({
			status: 'error',
			message: 'Admin secret not configured',
		});
	}

	if (typeof token !== 'string' || token !== secret) {
		return res.status(401).json({
			status: 'error',
			message: 'Invalid token',
		});
	}
	try {
		const market = await prisma.market.findUnique({
			where: { id: req.params.marketId },
			include: { feeds: true },
		});
		if (!market) {
			return res.status(404).json({
				status: 'error',
				message: 'Market not found',
			});
		}

		const parsedFeeds = parseStoredMarketFeeds(market.feeds);
		if (!parsedFeeds.ok) {
			return res.status(422).json({
				status: 'error',
				message: `Market has invalid exchange feeds: ${parsedFeeds.error}`,
				marketId: market.id,
			});
		}

		try {
			const reply = await sendToEngineQueue({
				messageType: 'create_market',
				marketId: market.id,
				symbol: market.symbol,
				feeds: parsedFeeds.feeds,
			});

			if (reply.status !== 'accepted') {
				return res.status(reply.status === 'rejected' ? 422 : 502).json({
					status: 'error',
					message:
						reply.message ?? 'Engine did not confirm market initialization',
					marketId: market.id,
				});
			}
		} catch (e) {
			if (respondIfOperationPending(res, e)) return;
			return res.status(503).json({
				status: 'error',
				message: 'Error while creating market',
				marketId: market.id,
			});
		}

		return res.status(200).json({
			status: 'success',
			message: 'Market initialized in engine',
			marketId: market.id,
		});
	} catch (e) {
		if (respondIfOperationPending(res, e)) return;
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message,
		});
	}
});

adminRoute.post('/markets/launch', async (req, res) => {
	const { marketId } = req.body;
	if (typeof marketId !== 'string' || !marketId.trim()) {
		return res.status(400).json({
			status: 'error',
			message: 'Enter valid details',
		});
	}

	const token = req.headers.token;
	if (!process.env.ADMIN_SECRET) {
		return res.status(500).json({
			status: 'error',
			message: 'Admin secret not available in server',
		});
	}

	if (typeof token !== 'string' || token !== process.env.ADMIN_SECRET) {
		return res.status(401).json({
			status: 'error',
			message: 'Invalid token',
		});
	}

	try {
		const market = await prisma.market.findFirst({
			where: { id: marketId },
			include: { feeds: true },
		});
		if (!market) {
			return res.status(404).json({
				status: 'error',
				message: 'Market not found',
			});
		}

		const parsedFeeds = parseStoredMarketFeeds(market.feeds);
		if (!parsedFeeds.ok) {
			return res.status(422).json({
				status: 'error',
				message: `Market has invalid exchange feeds: ${parsedFeeds.error}`,
				marketId,
			});
		}

		try {
			const queueLoopbackResponse = await sendToEngineQueue({
				messageType: 'create_market',
				marketId,
				symbol: market.symbol,
				feeds: parsedFeeds.feeds,
			});

			if (queueLoopbackResponse.status !== 'accepted') {
				return res
					.status(queueLoopbackResponse.status === 'rejected' ? 422 : 502)
					.json({
						status: 'error',
						message:
							queueLoopbackResponse.message ??
							'Engine did not confirm market initialization',
						marketId,
					});
			}
		} catch (e) {
			if (respondIfOperationPending(res, e)) return;
			return res.status(503).json({
				status: 'error',
				message: 'Initialization unconfirmed. Retry using the below market ID',
				marketId,
			});
		}

		try {
			const users = await prisma.user.findMany({
				select: {
					id: true,
					balance: true,
				},
			});
			for (const user of users) {
				try {
					const queueLoopbackResponse = await sendToEngineQueue({
						messageType: 'onramp',
						userId: user.id,
						amount: user.balance,
					});

					if (queueLoopbackResponse.status !== 'accepted') {
						return res.status(502).json({
							status: 'error',
							message: 'Engine did not confirm user balance initialization',
							marketId,
						});
					}
				} catch (e) {
					if (respondIfOperationPending(res, e)) return;
					return res.status(503).json({
						status: 'error',
						message:
							'Initialization unconfirmed. Retry using the below market ID',
					});
				}
			}
		} catch (e) {
			if (respondIfOperationPending(res, e)) return;
			const { code, message } = getPrismaErrorDetails(e);
			return res.status(code!).json({
				status: 'error',
				message,
			});
		}

		return res.status(200).json({
			status: 'success',
			message: 'Market initialized. Orderbook is now open to accept new orders',
		});
	} catch (e) {
		if (respondIfOperationPending(res, e)) return;
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message,
		});
	}
});
