import express from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from 'db';

import { authMiddleware } from './middleware';
import { loopback } from './loopback';

const JWT_SECRET = process.env.PUBLIC_JWT_SECRET;

const app = express();
app.use(express.json());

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
				password,
			},
		});

		if (!targetUser) {
			return res.status(404).json({
				status: 'error',
				message: 'User not found',
			});
		}

		if (password !== targetUser.password) {
			return res.status(400).json({
				status: 'error',
				message: 'Invalid password',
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
		});
	}
});

function addDecimalStrings(str1: string, str2: string) {
	const getDecimals = (numStr: string): number => {
		const parts = numStr.split('.');
		return parts.length > 1 ? parts[1].length : 0;
	};

	const decimals1: number = getDecimals(str1);
	const decimals2: number = getDecimals(str2);
	const maxDecimals: number = Math.max(decimals1, decimals2);
	const factor: number = Math.pow(10, maxDecimals);

	const num1: number = Math.round(Number(str1) * factor);
	const num2: number = Math.round(Number(str2) * factor);

	return ((num1 + num2) / factor).toString();
}

app.post('/onramp', authMiddleware, async (req, res) => {
	try {
		console.log('hello');
		const userId: string = req.userId!;
		console.log(userId);

		const { amount } = req.body;

		const userData = await prisma.user.findFirst({ where: { id: userId } });
		if (!userData) {
			return res.status(401).json({
				status: 'error',
				message: 'User not found',
			});
		}

		const prevBalance = userData.balance;
		const newBalance = addDecimalStrings(prevBalance, amount);

		const response = await prisma.user.update({
			where: { id: userId },
			data: { balance: newBalance },
		});

		const queueLoopbackResponse = await loopback({
			messageType: 'onramp',
			userId: userId,
			amount: newBalance,
		});

		console.log(queueLoopbackResponse);

		return res.status(200).json({
			status: 'success',
			message: 'Balance deposited successfully',
		});
	} catch (e) {
		console.error('Onramp failed:', e);
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
		});
	}
});

app.post('/order', authMiddleware, (req, res) => {});

app.delete('/order', async (req, res) => {
	const userId = req.userId;
	const { type, price, qty, market_id, side } = req.body;
	await client.lPush(
		'incoming-order',
		JSON.stringify({
			type,
			price,
			qty,
			market_id,
			side,
			userId,
		}),
	);
});

app.post('/admin/market', async (req, res) => {
	try {
		const { symbol, imageUrl } = req.body;
		const token = req.headers.token;

		if (token != process.env.ADMIN_SECRET) {
			return res.status(401).json({
				status: 'error',
				message: 'Invalid token',
			});
		}

		const response = await prisma.market.create({
			data: {
				slug: symbol,
				imageUrl,
			},
		});

		const queueLoopbackResponse = await loopback({
			messageType: 'create_market',
			marketId: response.id,
		});

		if (!response) {
			return res.status(404).json({
				status: 'error',
				message: 'Error while creating market',
			});
		}
	} catch (e) {
		return res.status(500).json({
			status: 'error',
			message: 'Internal server error',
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

app.listen(3000, () => {
	console.log('Backend started at port 3000');
});
