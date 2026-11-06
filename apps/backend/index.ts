import express, {
	type Request,
	type Response,
	type NextFunction,
} from 'express';
import jwt from 'jsonwebtoken';
import { prisma, Prisma } from 'db';
import Decimal from 'decimal.js';

import { authMiddleware } from './middleware';
import { loopback } from './loopback';
import type { CreateOrderCommand } from 'commons';

const JWT_SECRET = process.env.PUBLIC_JWT_SECRET;

const app = express();
app.use(express.json());

app.use((req, res, next) => {
	if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
		return next();
	}

	if (
		req.body === null ||
		typeof req.body !== 'object' ||
		Array.isArray(req.body)
	) {
		return res.status(400).json({
			status: 'error',
			message: 'Request body must be a JSON object',
		});
	}

	next();
});

const Money = Decimal.clone({ precision: 40 });

function addDecimalStrings(balance: string, depositAmount: string) {
	return new Money(balance).plus(depositAmount).toFixed();
}

function positiveStringCheck(num: string) {
	return typeof num === 'string' && /^\d+(\.\d+)?$/.test(num);
}

app.post('/signup', async (req, res) => {
	try {
		const { username, email, password } = req.body;

		if (
			typeof username !== 'string' ||
			typeof email !== 'string' ||
			typeof password !== 'string' ||
			!username.trim() ||
			!email.trim() ||
			!password.trim()
		) {
			return res
				.status(400)
				.json({ status: 'error', message: 'Invalid input' });
		}

		if (password.length < 8) {
			return res.status(400).json({
				status: 'error',
				message: 'Password must be greater than 8 characters',
			});
		}

		const response = await prisma.user.create({
			data: {
				username,
				email,
				password,
			},
		});

		return res.status(201).json({
			status: 'success',
			message: 'New user added',
			id: response.id,
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
			error: e,
		});
	}
});

app.post('/signin', async (req, res) => {
	try {
		const { username, password } = req.body;

		if (
			typeof username !== 'string' ||
			typeof password !== 'string' ||
			!username.trim() ||
			!password.trim()
		) {
			return res
				.status(400)
				.json({ status: 'error', message: 'Invalid input' });
		}

		const targetUser = await prisma.user.findFirst({
			where: {
				username,
			},
		});

		if (!targetUser) {
			return res.status(404).json({
				status: 'error',
				message: 'User not found',
			});
		}

		if (password !== targetUser.password) {
			return res.status(404).json({
				status: 'error',
				message: 'User not found',
			});
		}

		const token = jwt.sign({ userId: targetUser.id }, JWT_SECRET!, {
			expiresIn: '1h',
		});

		return res.status(201).json({
			status: 'success',
			message: 'Login successful',
			token: token,
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
			error: e,
		});
	}
});

app.post('/onramp', authMiddleware, async (req, res) => {
	try {
		const userId: string = req.userId!;
		const { amount } = req.body;
		if (!positiveStringCheck(amount) || !new Money(amount).gt(0)) {
			return res.status(400).json({
				status: 'error',
				message: 'Enter a valid positive number for amount',
			});
		}

		const userData = await prisma.user.findFirst({ where: { id: userId } });
		if (!userData) {
			return res.status(401).json({
				status: 'error',
				message: 'User not found',
			});
		}

		const prevBalance = userData.balance;
		const newBalance = addDecimalStrings(prevBalance, amount);

		try {
			const response = await loopback({
				messageType: 'onramp',
				userId: userId,
				amount: newBalance,
			});

			if (response.status === 'rejected') {
				return res.status(422).json({
					status: 'error',
					message: response.message ?? 'Engine rejected the deposit',
				});
			}

			if (response.status !== 'accepted') {
				return res.status(502).json({
					status: 'error',
					message: 'Invalid engine response',
				});
			}
			if (response.status === 'accepted') {
				try {
					await prisma.user.update({
						where: { id: userId },
						data: { balance: newBalance },
					});
				} catch (e) {
					if (e instanceof Prisma.PrismaClientKnownRequestError) {
						if (e.code === 'P2002') {
							return res.status(409).json({
								error: 'Unique constraint violation: Duplicate data.',
							});
						}
						if (e.code === 'P2025') {
							return res
								.status(404)
								.json({ error: 'The requested record was not found.' });
						}
					}

					return res.status(400).json({
						status: 'error',
						message: 'Database did not respond',
					});
				}
			}
		} catch (e) {
			const message = e instanceof Error ? e.message : 'Engine did not respond';

			return res.status(400).json({
				status: 'error',
				message: message,
			});
		}

		return res.status(200).json({
			status: 'success',
			message: 'Balance deposited successfully',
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

app.post('/order', authMiddleware, async (req, res) => {
	try {
		const userId: string = req.userId!;
		if (!userId) {
			return res.status(400).json({
				status: 'error',
				message: 'Unauthorized access',
			});
		}

		const { marketId, orderType, price, side, qty, leverage } = req.body;
		if (
			!marketId ||
			typeof marketId !== 'string' ||
			!orderType ||
			(orderType !== 'limit' && orderType !== 'market') ||
			!side ||
			(side !== 'buy' && side !== 'sell') ||
			!positiveStringCheck(qty) ||
			!new Money(qty).gt(0) ||
			!positiveStringCheck(leverage) ||
			!new Money(leverage).gte(1)
		) {
			return res.status(400).json({
				status: 'error',
				message: 'Enter complete details',
			});
		}

		if (
			orderType === 'limit' &&
			(!positiveStringCheck(price) || !new Money(price).gt(0))
		) {
			return res.status(400).json({
				status: 'error',
				message: 'Limit orders must have positive decimal price',
			});
		}

		const orderId: string = 'order-' + Math.random();
		const commonCreateOrder = {
			messageType: 'create_order' as const,
			userId,
			orderId,
			marketId,
			side,
			qty,
			leverage,
		};
		const createOrderCommand: CreateOrderCommand =
			orderType === 'limit'
				? { ...commonCreateOrder, type: 'limit', price }
				: { ...commonCreateOrder, type: 'market' };

		const queueLoopbackResponse = await loopback(createOrderCommand);

		if (queueLoopbackResponse.status === 'rejected') {
			return res.status(422).json({
				status: 'error',
				message: queueLoopbackResponse.message ?? 'Engine rejected the order',
			});
		}

		if (
			queueLoopbackResponse.status !== 'accepted' ||
			!queueLoopbackResponse.result ||
			queueLoopbackResponse.orderId !== orderId ||
			typeof queueLoopbackResponse.initialMargin !== 'string'
		) {
			return res.status(502).json({
				status: 'error',
				message: 'Invalid order response from engine',
			});
		}

		return res.status(200).json({
			status: 'success',
			message: 'Order accepted and margin reserved',
			orderId,
			initialMargin: queueLoopbackResponse.initialMargin,
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
			error: e,
		});
	}
});

app.delete('/order', authMiddleware, async (req, res) => {
	const userId = req.userId;
	if (!userId) {
		return res.status(400).json({
			status: 'error',
			message: 'Unauthorized access',
		});
	}

	try {
		const userData = await prisma.user.findFirst({ where: { id: userId } });
		if (!userData) {
			return res.status(401).json({
				status: 'error',
				message: 'User not found',
			});
		}
	} catch (e) {
		return res.status(403).json({
			status: 'error',
			message: 'Unable to fetch details from database',
		});
	}

	const { marketId, orderId } = req.body;
	if (
		!marketId ||
		typeof marketId !== 'string' ||
		!orderId ||
		typeof orderId !== 'string' ||
		!orderId.includes('order-')
	) {
		return res.status(400).json({
			status: 'error',
			message: 'Enter complete details',
		});
	}

	try {
		const queueLoopbackResponse = await loopback({
			messageType: 'cancel_order',
			marketId: marketId,
			orderId: orderId,
			userId: userId,
		});
		if (queueLoopbackResponse.status === 'rejected') {
			return res.status(422).json({
				status: 'error',
				message: queueLoopbackResponse.message ?? 'Engine rejected the deposit',
			});
		}
		if (queueLoopbackResponse.status !== 'accepted') {
			return res.status(502).json({
				status: 'error',
				message: 'Invalid engine response',
			});
		}
		return res.status(200).json({
			status: 'success',
			message: 'Order deleted successfully',
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Engine unavailable',
			error: e,
		});
	}
});

app.post('/admin/market', async (req, res) => {
	const { slug, imageUrl } = req.body ?? {};
	if (
		typeof slug !== 'string' ||
		!slug.trim() ||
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
			},
		});

		const marketId = response.id;

		try {
			const queueLoopbackResponse = await loopback({
				messageType: 'create_market',
				marketId: marketId,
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
		if (
			e instanceof Prisma.PrismaClientKnownRequestError &&
			e.code === 'P2002'
		) {
			return res.status(409).json({
				status: 'error',
				message: 'Market slug already exists',
			});
		}
		return res.status(500).json({
			status: 'error',
			message: 'Internal server error',
		});
	}
});

app.post('/admin/market/:marketId/retry', async (req, res) => {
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
			const reply = await loopback({
				messageType: 'create_market',
				marketId: market.id,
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
		return res.status(500).json({
			status: 'error',
			message: 'Internal server error',
			error: e,
		});
	}
});

app.post('/admin/markets/launch', async (req, res) => {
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
			const queueLoopbackResponse = await loopback({
				messageType: 'create_market',
				marketId: marketId,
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
					const queueLoopbackResponse = await loopback({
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
			return res.status(403).json({
				status: 'error',
				message: 'Unable to fetch users from database',
			});
		}

		return res.status(200).json({
			status: 'success',
			message: 'Market initialized. Orderbook is now open to accept new orders',
		});
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
		});
	}
});

app.get('/equity/available', (req, res) => {});
app.get('/positions/open/:marketId', (req, res) => {});
app.get('/positions/closed/:marketId', (req, res) => {});
app.get('/orders/open/:marketId', (req, res) => {});
app.get('/orders/:marketId', (req, res) => {});
app.get('/fills', (req, res) => {});

async function liqudationChecks(asset: string, price: number) {}

async function onPriceUpdateFromBinance(asset: string, price: number) {
	liqudationChecks(asset, price);
}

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

export { app };

if (import.meta.main) {
	app.listen(3000, () => {
		console.log('Backend started at port 3000');
	});
}
