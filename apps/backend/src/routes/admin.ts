import { prisma } from 'db';
import { Router } from 'express';

import { getPrismaErrorDetails } from 'db/handleErrors';
import { sendToEngineQueue } from '../infrastructure/redis/engineQueue/sendToEngineQueue';

export const adminRoute = Router();

adminRoute.post('/market', async (req, res) => {
	const { slug, imageUrl, wssURL, httpsURL } = req.body ?? {};
	if (
		typeof slug !== 'string' ||
		!slug.trim() ||
		typeof imageUrl !== 'string' ||
		!imageUrl.trim() ||
		!URL.canParse(imageUrl.trim()) ||
		typeof wssURL !== 'string' ||
		!URL.canParse(wssURL.trim()) ||
		typeof httpsURL !== 'string' ||
		!URL.canParse(httpsURL.trim())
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
	const wsUrl = new URL(wssURL.trim());
	const httpUrl = new URL(httpsURL.trim());
	if (wsUrl.protocol !== 'wss:' && wsUrl.protocol !== 'ws:') {
		return res.status(400).json({ status: 'error', message: 'WebSocket URL must use WS or WSS' });
	}
	if (httpUrl.protocol !== 'https:' && httpUrl.protocol !== 'http:') {
		return res.status(400).json({ status: 'error', message: 'HTTP URL must use HTTP or HTTPS' });
	}
	const symbol = new URLSearchParams(httpUrl.search).get('symbol');
	if (!symbol) {
		return res.status(400).json({ status: 'error', message: 'HTTP URL must include a symbol query parameter' });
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
				imageUrl: url.toString(),
				wssURL: wsUrl.toString(),
				httpsURL: httpUrl.toString(),
			},
		});

		const marketId = response.id;

		try {
			const queueLoopbackResponse = await sendToEngineQueue({
				messageType: 'create_market',
				marketId: marketId,
				wssURL: wsUrl.toString(),
				httpsURL: httpUrl.toString(),
				symbol,
			});

			if (queueLoopbackResponse.status !== 'accepted') {
				return res.status(502).json({
					status: 'error',
					message: 'Engine did not confirm market initialization',
					marketId,
				});
			}
		} catch (e) {
			return res.status(503).json({
				status: 'error',
				message: 'Initialization unconfirmed. Retry using the below market ID',
				marketId: marketId,
			});
		}

		return res.status(201).json({
			status: 'success',
			message: 'Market created successfully',
			marketId: marketId,
		});
	} catch (e) {
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message: message,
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
		});
		if (!market) {
			return res.status(404).json({
				status: 'error',
				message: 'Market not found',
			});
		}

		try {
			const reply = await sendToEngineQueue({
				messageType: 'create_market',
				marketId: market.id,
				wssURL: market.wssURL,
				httpsURL: market.httpsURL,
				symbol: new URLSearchParams(new URL(market.httpsURL).search).get('symbol') ?? market.slug,
			});

			if (reply.status !== 'accepted') {
				return res.status(502).json({
					status: 'error',
					message: 'Engine did not confirm market initialization',
					marketId: market.id,
				});
			}
		} catch (e) {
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
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message: message,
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
		const response = await prisma.market.findFirst({
			where: { id: marketId },
		});
		if (!response) {
			return res.status(404).json({
				status: 'error',
				message: 'Market not found',
			});
		}

		try {
			const queueLoopbackResponse = await sendToEngineQueue({
				messageType: 'create_market',
				marketId: marketId,
				wssURL: response.wssURL,
				httpsURL: response.httpsURL,
				symbol: new URLSearchParams(new URL(response.httpsURL).search).get('symbol') ?? response.slug,
			});

			if (queueLoopbackResponse.status !== 'accepted') {
				return res.status(502).json({
					status: 'error',
					message: 'Engine did not confirm market initialization',
					marketId,
				});
			}
		} catch (e) {
			return res.status(503).json({
				status: 'error',
				message: 'Initialization unconfirmed. Retry using the below market ID',
				marketId: marketId,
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
					return res.status(503).json({
						status: 'error',
						message:
							'Initialization unconfirmed. Retry using the below market ID',
					});
				}
			}
		} catch (e) {
			const { code, message } = getPrismaErrorDetails(e);
			return res.status(code!).json({
				status: 'error',
				message: message,
			});
		}

		return res.status(200).json({
			status: 'success',
			message: 'Market initialized. Orderbook is now open to accept new orders',
		});
	} catch (e) {
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message: message,
		});
	}
});
