import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';

export type JwtVerificationResult =
	| { ok: true; userId: string }
	| { ok: false; status: 401; message: string };

/**
 * Verifies the `token` header JWT against `PUBLIC_JWT_SECRET` and attaches
 * `req.userId` when valid. Always fails closed with 401 on missing/invalid/expired tokens.
 */
export function verifyJwtFromRequest(req: Request): JwtVerificationResult {
	const rawToken = req.headers.token;
	const token = typeof rawToken === 'string' ? rawToken.trim() : '';
	const secret = process.env.PUBLIC_JWT_SECRET;

	if (!token || !secret || !secret.trim()) {
		return {
			ok: false,
			status: 401,
			message: 'Unauthorized',
		};
	}

	try {
		const decoded = jwt.verify(token, secret) as JwtPayload;
		if (typeof decoded.userId === 'string' && decoded.userId.trim()) {
			const userId = decoded.userId.trim();
			req.userId = userId;
			return { ok: true, userId };
		}
		if (typeof decoded.userId === 'number' && Number.isFinite(decoded.userId)) {
			const userId = String(decoded.userId);
			req.userId = userId;
			return { ok: true, userId };
		}
	} catch {
		// Invalid or expired token fails closed below.
	}

	return {
		ok: false,
		status: 401,
		message: 'Unauthorized',
	};
}

export function authMiddleware(
	req: Request,
	res: Response,
	next: NextFunction,
) {
	const result = verifyJwtFromRequest(req);
	if (!result.ok) {
		return res.status(result.status).json({
			status: 'error',
			message: result.message,
		});
	}
	return next();
}

export {
	isAdmin,
	createIsAdminMiddleware,
	createRequireAdminKeyMiddleware,
	createRequireAdminUserMiddleware,
	extractAdminKey,
	requireAdminKey,
	requireAdminUser,
	verifyAdminAccess,
	verifyAdminKey,
	verifyAdminUser,
} from './isAdmin';
