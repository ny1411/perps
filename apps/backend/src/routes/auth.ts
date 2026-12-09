import { authMiddleware } from '../middleware/authMiddleware';
import { Router } from 'express';
import { prisma } from 'db';
import jwt from 'jsonwebtoken';
import { getPrismaErrorDetails } from 'db/handleErrors';

const JWT_SECRET = process.env.PUBLIC_JWT_SECRET;

export const authRouter = Router();

authRouter.post('/signup', async (req, res) => {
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
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message: message,
		});
	}
});

authRouter.post('/signin', async (req, res) => {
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
		const { code, message } = getPrismaErrorDetails(e);
		return res.status(code!).json({
			status: 'error',
			message: message,
		});
	}
});

// Lightweight identity endpoint, independent of engine availability.
authRouter.get('/me', authMiddleware, async (req, res) => {
	res.set('Cache-Control', 'no-store');
	try {
		const user = await prisma.user.findUnique({
			where: { id: req.userId! },
			select: { id: true, username: true, email: true, isAdmin: true },
		});
		if (!user) return res.status(401).json({ status: 'error', message: 'Unauthorized' });
		return res.json({ status: 'success', user });
	} catch {
		return res.status(503).json({ status: 'error', message: 'User verification unavailable' });
	}
});
