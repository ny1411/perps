import { authMiddleware } from '../middleware/authMiddleware';
import { Router } from 'express';
import { prisma, Prisma } from 'db';
import jwt from 'jsonwebtoken';
import { getPrismaErrorDetails } from 'db/handleErrors';

export const authRouter = Router();

// Precomputed dummy Argon2id hash so unknown usernames take the same verification time.
const DUMMY_PASSWORD_HASH =
	'$argon2id$v=19$m=65536,t=2,p=1$cUmT9U5j0B7vd/ovml7fblU0vfLy1vbhLWL5IhPkHnU$mUUsH1pNJhrFT5z5X1xJOqp6XrBEZIHKnqkZmI+5Q3Y';

function isPrismaError(error: unknown): boolean {
	if (
		typeof Prisma?.PrismaClientKnownRequestError === 'function' &&
		error instanceof Prisma.PrismaClientKnownRequestError
	) {
		return true;
	}
	if (
		typeof Prisma?.PrismaClientInitializationError === 'function' &&
		error instanceof Prisma.PrismaClientInitializationError
	) {
		return true;
	}
	if (
		typeof Prisma?.PrismaClientUnknownRequestError === 'function' &&
		error instanceof Prisma.PrismaClientUnknownRequestError
	) {
		return true;
	}
	return false;
}

async function verifyPassword(
	password: string,
	passwordHash: string,
): Promise<boolean> {
	if (typeof passwordHash !== 'string' || !passwordHash) {
		return false;
	}
	try {
		return await Bun.password.verify(password, passwordHash);
	} catch {
		return false;
	}
}

authRouter.post('/signup', async (req, res) => {
	try {
		const { username, email, password } = req.body ?? {};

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

		const cleanUsername = username.trim();
		const cleanEmail = email.trim();
		const passwordHash = await Bun.password.hash(password);

		const response = await prisma.user.create({
			data: {
				username: cleanUsername,
				email: cleanEmail,
				password: passwordHash,
			},
		});

		return res.status(201).json({
			status: 'success',
			message: 'New user added',
			id: response.id,
		});
	} catch (e) {
		if (isPrismaError(e)) {
			const { code, message } = getPrismaErrorDetails(e);
			return res.status(code ?? 500).json({
				status: 'error',
				message,
			});
		}
		console.error('Signup failed:', e);
		return res.status(500).json({
			status: 'error',
			message: 'Internal server error',
		});
	}
});

authRouter.post('/signin', async (req, res) => {
	try {
		const { username, password } = req.body ?? {};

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

		const cleanUsername = username.trim();
		const targetUser = await prisma.user.findFirst({
			where: {
				username: cleanUsername,
			},
		});

		const storedHash =
			targetUser && typeof targetUser.password === 'string' && targetUser.password
				? targetUser.password
				: DUMMY_PASSWORD_HASH;
		const isValidPassword = await verifyPassword(password, storedHash);
		if (!targetUser || !isValidPassword) {
			return res.status(404).json({
				status: 'error',
				message: 'User not found',
			});
		}

		const jwtSecret = process.env.PUBLIC_JWT_SECRET;
		if (!jwtSecret || !jwtSecret.trim()) {
			console.error('Signin failed: PUBLIC_JWT_SECRET is not configured');
			return res.status(500).json({
				status: 'error',
				message: 'JWT secret not configured',
			});
		}

		const token = jwt.sign({ userId: targetUser.id }, jwtSecret, {
			expiresIn: '1h',
		});

		return res.status(201).json({
			status: 'success',
			message: 'Login successful',
			token: token,
		});
	} catch (e) {
		if (isPrismaError(e)) {
			const { code, message } = getPrismaErrorDetails(e);
			return res.status(code ?? 500).json({
				status: 'error',
				message,
			});
		}
		console.error('Signin failed:', e);
		return res.status(500).json({
			status: 'error',
			message: 'Internal server error',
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
