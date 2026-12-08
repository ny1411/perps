import { OperationPendingError } from './infrastructure/redis/engineQueue/operationPending';
import { operationsRouter } from './routes/operations';
import express, {
	type Request,
	type Response,
	type NextFunction,
} from 'express';
import { prisma, Prisma } from 'db';
import { getPrismaErrorDetails } from 'db/handleErrors';

import { authMiddleware } from './middleware/authMiddleware';
import { sendToEngineQueue } from './infrastructure/redis/engineQueue/sendToEngineQueue';
import './infrastructure/redis/engineQueue/readFromEngineQueue';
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
import { requireJsonObjectBody } from './middleware/requireJsonObjectBody';
import { runForUser } from './utils/userQueue';

/* 
later implementation

import { onPriceUpdateFromBinance } from './services/liquidationCheck.service';
*/

export function createApp() {
	const app = express();

	app.use(express.json());

	app.use(requireJsonObjectBody);

	app.use('/auth', authRouter);

	app.get('/dashboard', authMiddleware, async (req, res) => {
		try {
			const userId: string = req.userId!;
			if (!userId) {
				return res.status(400).json({
					status: 'error',
					message: 'Unauthorized access',
				});
			}

			try {
				const markets = await prisma.market.findMany({
					select: {
						id: true,
						slug: true,
						symbol: true,
						imageUrl: true,
					},
				});

				return res.status(200).json({
					status: 'success',
					message: 'Fetched markets from database successfully',
					markets,
				});
			} catch (e) {
				if (e instanceof Prisma.PrismaClientKnownRequestError) {
					const { code, message } = getPrismaErrorDetails(e);
					return res.status(code!).json({
						status: 'error',
						message: message,
					});
				}

				const message =
					e instanceof Error ? e.message : 'Engine did not respond';

				return res.status(400).json({
					status: 'error',
					message: message,
				});
			}
		} catch (e) {
			return res.status(500).json({
				status: 'error',
				message: 'Internal server error',
				error: e,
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
					if (e instanceof OperationPendingError) {
						return {
							status: 'pending',
							code: 202,
							message: e.message,
							operationId: e.operationId,
						};
					}
					if (e instanceof Prisma.PrismaClientKnownRequestError) {
						const { code, message } = getPrismaErrorDetails(e);
						return {
							status: 'error',
							code: code,
							message: message,
						};
					}

					const message =
						e instanceof Error ? e.message : 'Engine did not respond';

					return {
						status: 'error',
						code: 400,
						message: message,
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
				error: e,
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
			if (e instanceof OperationPendingError) {
				return res.status(503).json({
					status: 'error',
					message: 'Account temporarily unavailable',
				});
			}
			if (e instanceof Prisma.PrismaClientKnownRequestError) {
				const { code, message } = getPrismaErrorDetails(e);
				return res.status(code ?? 500).json({ status: 'error', message });
			}
			return res
				.status(500)
				.json({ status: 'error', message: 'Unable to fetch account' });
		}
	});

	app.use('/operations', operationsRouter);
	app.use('/orders', ordersRoute);

	app.use('/admin', adminRoute);

	app.use('/positions', positionsRouter);

	app.use('/risk', riskRouter);

	/* 
    later implementation
	
    app.get('/equity/available', (req, res) => {});
	app.get('/fills', (req, res) => {});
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

		next(error);
	});

	return app;
}
