import express, {
	type Request,
	type Response,
	type NextFunction,
} from 'express';
import { prisma, Prisma } from 'db';
import { getPrismaErrorDetails } from 'db/handleErrors';

import { authMiddleware } from './middleware/authMiddleware';
import {
	createRateLimiter,
	createRedisRateLimitStore,
	getIpRateLimitKey,
	getUserOrIpRateLimitKey,
	type RateLimitStore,
} from './middleware/rateLimit';
import { corsMiddleware, securityHeaders } from './middleware/security';
import { client as redisClient } from './infrastructure/redis/engineQueue/redisClient';
import { sendToEngineQueue } from './infrastructure/redis/engineQueue/sendToEngineQueue';
import './infrastructure/redis/engineQueue/readFromEngineQueue';
import './infrastructure/redis/marketHistoryConsumer';
import {
	addDecimalStrings,
	isGreaterThanZero,
	isPositiveDecimalString,
} from './utils/money';
import { authRouter } from './routes/auth';
import { ordersRoute } from './routes/order';
import { adminRoute } from './routes/admin';
import { positionsRouter } from './routes/positions';
import { riskRouter } from './routes/risk';
import { marketsHistoryRouter } from './routes/markets';
import { fetchMarketSparklinesMap } from './services/marketData.service';
import { requireJsonObjectBody } from './middleware/requireJsonObjectBody';
import { runForUser } from './utils/userQueue';

/* 
later implementation

import { onPriceUpdateFromBinance } from './services/liquidationCheck.service';
*/

export interface CreateAppOptions {
	rateLimitStore?: RateLimitStore;
}

export function createApp(options: CreateAppOptions = {}) {
	const app = express();

	// Trust NGINX (1 hop) or ALB + NGINX (2 hops) via TRUST_PROXY_HOPS.
	const rawTrustProxyHops = process.env.TRUST_PROXY_HOPS;
	const parsedTrustProxyHops =
		rawTrustProxyHops !== undefined && rawTrustProxyHops.trim() !== ''
			? Number(rawTrustProxyHops)
			: 1;
	app.set(
		'trust proxy',
		Number.isInteger(parsedTrustProxyHops) && parsedTrustProxyHops >= 0
			? parsedTrustProxyHops
			: 1,
	);
	app.disable('x-powered-by');

	app.use(securityHeaders);
	app.use(corsMiddleware);
	app.use(express.json({ limit: '1mb' }));

	app.get('/health', (_req, res) => {
		return res.status(200).json({ status: 'ok' });
	});

	const rateLimitStore =
		options.rateLimitStore ?? createRedisRateLimitStore(redisClient);
	const authLimiter = createRateLimiter({
		name: 'auth',
		windowMs: 60_000,
		max: 20,
		keyGenerator: getIpRateLimitKey,
		store: rateLimitStore,
	});
	const apiLimiter = createRateLimiter({
		name: 'api',
		windowMs: 60_000,
		max: 300,
		keyGenerator: getUserOrIpRateLimitKey,
		store: rateLimitStore,
	});

	app.use(requireJsonObjectBody);

	app.post('/auth/signin', authLimiter);
	app.post('/auth/signup', authLimiter);
	app.use(apiLimiter);

	app.use('/auth', authRouter);

	async function handleMarketCatalogRequest(
		res: Response,
		options: { includeMessage?: boolean; logLabel: string },
	) {
		try {
			const markets = await prisma.market.findMany({
				select: {
					id: true,
					slug: true,
					symbol: true,
					imageUrl: true,
				},
			});

			const marketIds = markets.map((market) => market.id);
			const sparklinesById = await fetchMarketSparklinesMap(prisma, marketIds);

			const publicMarkets = markets.map((market) => {
				const sparkline = sparklinesById[market.id];
				return {
					id: market.id,
					slug: market.slug,
					symbol: market.symbol,
					imageUrl: market.imageUrl,
					priceHistory: sparkline?.priceHistory ?? [],
					change24h: sparkline?.change24h ?? null,
					volume24h: sparkline?.volume24h ?? 0,
				};
			});

			return res.status(200).json({
				status: 'success',
				...(options.includeMessage
					? { message: 'Fetched markets from database successfully' }
					: {}),
				markets: publicMarkets,
			});
		} catch (e) {
			if (
				typeof Prisma?.PrismaClientKnownRequestError === 'function' &&
				e instanceof Prisma.PrismaClientKnownRequestError
			) {
				const { code, message } = getPrismaErrorDetails(e);
				return res.status(code ?? 500).json({
					status: 'error',
					message,
				});
			}

			console.error(`${options.logLabel} query failed:`, e);
			return res.status(500).json({
				status: 'error',
				message: 'Internal server error',
			});
		}
	}

	app.get('/markets', async (_req, res) => {
		return handleMarketCatalogRequest(res, { logLabel: 'Markets' });
	});

	app.use('/markets', marketsHistoryRouter);

	app.get('/dashboard', authMiddleware, async (req, res) => {
		try {
			const userId: string = req.userId!;
			if (!userId) {
				return res.status(400).json({
					status: 'error',
					message: 'Unauthorized access',
				});
			}

			return handleMarketCatalogRequest(res, {
				includeMessage: true,
				logLabel: 'Dashboard',
			});
		} catch (e) {
			console.error('Dashboard failed:', e);
			return res.status(500).json({
				status: 'error',
				message: 'Internal server error',
			});
		}
	});

	app.post('/onramp', authMiddleware, async (req, res) => {
		console.log('inside onramp endpoint');
		try {
			const userId: string = req.userId!;
			if (!userId) {
				return res.status(400).json({
					status: 'error',
					message: 'Unauthorized access',
				});
			}

			const { amount } = req.body;
			if (!isPositiveDecimalString(amount) || !isGreaterThanZero(amount)) {
				return res.status(400).json({
					status: 'error',
					message: 'Enter a valid positive number for amount',
				});
			}
			console.log('checking user');

			const result = await runForUser(userId, async () => {
				const userData = await prisma.user.findFirst({ where: { id: userId } });
				if (!userData) {
					return {
						status: 'error',
						code: 401,
						message: 'User not found',
					};
				}

				const prevBalance = userData.balance;
				const newBalance = addDecimalStrings(prevBalance, amount);

				try {
					console.log('sending userId to engine via loopback');
					const response = await sendToEngineQueue({
						messageType: 'onramp',
						userId: userId,
						amount: newBalance,
						depositAmount: amount,
					});

					if (response.status === 'rejected') {
						return {
							status: 'error',
							code: 422,
							message: response.message ?? 'Engine rejected the deposit',
						};
					}

					if (response.status !== 'accepted') {
						return {
							status: 'error',
							code: 502,
							message: 'Invalid engine response',
						};
					}
					// The durable reply consumer projects balances before resolving this waiter.
					// Writing again here could overwrite a newer engine settlement.
				} catch (e) {
					if (
						typeof Prisma?.PrismaClientKnownRequestError === 'function' &&
						e instanceof Prisma.PrismaClientKnownRequestError
					) {
						const { code, message } = getPrismaErrorDetails(e);
						return {
							status: 'error',
							code: code ?? 500,
							message: message,
						};
					}

					console.error('Onramp engine error:', e);
					return {
						status: 'error',
						code: 500,
						message: 'Engine unavailable',
					};
				}

				return {
					status: 'success',
					code: 200,
					message: 'Balance deposited successfully',
				};
			});

			return res.status(result.code ?? 400).json({
				status: result.status,
				message: result.message,
				operationId: 'operationId' in result ? result.operationId : undefined,
			});
		} catch (e) {
			console.error('Onramp failed:', e);
			return res.status(500).json({
				status: 'error',
				message: 'Engine unavailable',
			});
		}
	});

	app.get('/account', authMiddleware, async (req, res) => {
		res.set('Cache-Control', 'no-store');
		try {
			const userId = req.userId!;
			const user = await prisma.user.findFirst({
				where: { id: userId },
				select: { id: true, username: true, email: true },
			});
			if (!user) {
				return res
					.status(404)
					.json({ status: 'error', message: 'User not found' });
			}

			const reply = await sendToEngineQueue({
				messageType: 'get_account',
				userId,
			});
			if (reply.status === 'rejected') {
				return res.status(422).json({
					status: 'error',
					message: reply.message ?? 'Engine rejected the request',
				});
			}
			if (
				reply.status !== 'accepted' ||
				!reply.account ||
				reply.account.userId !== userId ||
				!Array.isArray(reply.account.positions) ||
				typeof reply.account.availableBalance !== 'string' ||
				typeof reply.account.lockedBalance !== 'string'
			) {
				return res
					.status(502)
					.json({ status: 'error', message: 'Invalid engine response' });
			}
			return res.status(200).json({
				status: 'success',
				user: { id: user.id, username: user.username, email: user.email },
				account: reply.account,
			});
		} catch (e) {
			if (
				typeof Prisma?.PrismaClientKnownRequestError === 'function' &&
				e instanceof Prisma.PrismaClientKnownRequestError
			) {
				const { code, message } = getPrismaErrorDetails(e);
				return res.status(code ?? 500).json({ status: 'error', message });
			}
			console.error('Fetch account failed:', e);
			return res
				.status(500)
				.json({ status: 'error', message: 'Unable to fetch account' });
		}
	});

	app.use('/orders', ordersRoute);

	app.use('/admin', adminRoute);

	app.use('/positions', positionsRouter);

	app.use('/risk', riskRouter);

	/* 
    later implementation
	
    app.get('/equity/available', (req, res) => {});
    */
	app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
		if (
			error instanceof SyntaxError &&
			'type' in error &&
			error.type === 'entity.parse.failed'
		) {
			return res.status(400).json({
				status: 'error',
				message: 'Malformed JSON body',
			});
		}

		if (
			error &&
			typeof error === 'object' &&
			'type' in error &&
			error.type === 'entity.too.large'
		) {
			return res.status(413).json({
				status: 'error',
				message: 'Request body too large',
			});
		}

		if (res.headersSent) {
			return next(error);
		}
		console.error('Unhandled request error:', error);
		return res.status(500).json({
			status: 'error',
			message: 'Internal server error',
		});
	});

	return app;
}
