import { createHash, timingSafeEqual } from 'node:crypto';
import { prisma } from 'db';
import type { NextFunction, Request, Response } from 'express';
import { verifyJwtFromRequest } from './authMiddleware';

export interface AdminUserRecord {
	id: string;
	isAdmin: boolean;
}

export type AdminUserLookup = (userId: string) => Promise<AdminUserRecord | null>;

export type AdminVerificationFailureStatus = 401 | 403 | 500 | 503;

export type AdminVerificationResult =
	| { ok: true; userId: string }
	| { ok: false; status: AdminVerificationFailureStatus; message: string };

export type AdminKeyVerificationResult =
	| { ok: true }
	| { ok: false; status: 403 | 500; message: string };

export interface IsAdminOptions {
	findUserById?: AdminUserLookup;
	getAdminSecret?: () => string | undefined;
}

const defaultFindUserById: AdminUserLookup = (userId: string) =>
	prisma.user.findUnique({
		where: { id: userId },
		select: { id: true, isAdmin: true },
	});

/**
 * Extracts a single non-empty `x-admin-key` header from an incoming request.
 * Rejects missing, whitespace-only, or duplicate array headers.
 */
export function extractAdminKey(req: Request): string | null {
	const rawHeader = req.headers['x-admin-key'];
	if (typeof rawHeader !== 'string') {
		return null;
	}
	if (!rawHeader.trim()) {
		return null;
	}
	return rawHeader;
}

/**
 * Performs a constant-time SHA-256 digest comparison between the caller's
 * `x-admin-key` and the server's configured `ADMIN_SECRET`, failing closed
 * if the server secret is missing or blank.
 */
export function verifyAdminKey(
	providedKey: string | null,
	configuredSecret: string | undefined,
): AdminKeyVerificationResult {
	if (typeof configuredSecret !== 'string' || !configuredSecret.trim()) {
		return {
			ok: false,
			status: 500,
			message: 'Admin secret not configured',
		};
	}

	if (!providedKey) {
		return {
			ok: false,
			status: 403,
			message: 'Forbidden',
		};
	}

	const providedDigest = createHash('sha256').update(providedKey).digest();
	const expectedDigest = createHash('sha256').update(configuredSecret).digest();

	if (!timingSafeEqual(providedDigest, expectedDigest)) {
		return {
			ok: false,
			status: 403,
			message: 'Forbidden',
		};
	}

	return { ok: true };
}

/**
 * Verifies against the authoritative database record that `userId` exists and
 * currently holds `isAdmin === true`.
 */
export async function verifyAdminUser(
	userId: string,
	findUserById: AdminUserLookup = defaultFindUserById,
): Promise<AdminVerificationResult> {
	if (typeof userId !== 'string' || !userId.trim()) {
		return {
			ok: false,
			status: 401,
			message: 'Unauthorized',
		};
	}

	try {
		const user = await findUserById(userId.trim());
		if (!user) {
			return {
				ok: false,
				status: 401,
				message: 'Unauthorized',
			};
		}
		if (user.isAdmin !== true) {
			return {
				ok: false,
				status: 403,
				message: 'Forbidden',
			};
		}
		return { ok: true, userId: user.id };
	} catch {
		return {
			ok: false,
			status: 503,
			message: 'Admin verification unavailable',
		};
	}
}

/**
 * Resolves the authenticated user ID from `req.userId` (when `authMiddleware`
 * ran earlier) or verifies `req.headers.token` directly so `isAdmin` works
 * reliably both chained and standalone.
 */
function resolveRequestUserId(req: Request): { ok: true; userId: string } | { ok: false; status: 401; message: string } {
	if (typeof req.userId === 'string' && req.userId.trim()) {
		return { ok: true, userId: req.userId.trim() };
	}
	return verifyJwtFromRequest(req);
}

/**
 * Full admin verification pipeline:
 * 1. Authenticated user JWT (`req.userId` or `req.headers.token`)
 * 2. Valid `x-admin-key` matching configured `ADMIN_SECRET`
 * 3. Authoritative database check (`User.isAdmin === true`)
 */
export async function verifyAdminAccess(
	req: Request,
	options: IsAdminOptions = {},
): Promise<AdminVerificationResult> {
	const authResult = resolveRequestUserId(req);
	if (!authResult.ok) {
		return authResult;
	}

	const configuredSecret = options.getAdminSecret
		? options.getAdminSecret()
		: process.env.ADMIN_SECRET;
	const keyResult = verifyAdminKey(extractAdminKey(req), configuredSecret);
	if (!keyResult.ok) {
		return keyResult;
	}

	return verifyAdminUser(
		authResult.userId,
		options.findUserById ?? defaultFindUserById,
	);
}

/**
 * Express middleware validating only the `x-admin-key` header against `ADMIN_SECRET`.
 */
export function createRequireAdminKeyMiddleware(
	getAdminSecret: () => string | undefined = () => process.env.ADMIN_SECRET,
) {
	return function requireAdminKey(
		req: Request,
		res: Response,
		next: NextFunction,
	) {
		res.set('Cache-Control', 'no-store');
		const keyResult = verifyAdminKey(extractAdminKey(req), getAdminSecret());
		if (!keyResult.ok) {
			return res.status(keyResult.status).json({
				status: 'error',
				message: keyResult.message,
			});
		}
		return next();
	};
}

export const requireAdminKey = createRequireAdminKeyMiddleware();

/**
 * Express middleware validating an authenticated user's authoritative `User.isAdmin` flag.
 */
export function createRequireAdminUserMiddleware(
	findUserById: AdminUserLookup = defaultFindUserById,
) {
	return async function requireAdminUser(
		req: Request,
		res: Response,
		next: NextFunction,
	) {
		res.set('Cache-Control', 'no-store');
		const authResult = resolveRequestUserId(req);
		if (!authResult.ok) {
			return res.status(authResult.status).json({
				status: 'error',
				message: authResult.message,
			});
		}

		const userResult = await verifyAdminUser(authResult.userId, findUserById);
		if (!userResult.ok) {
			return res.status(userResult.status).json({
				status: 'error',
				message: userResult.message,
			});
		}

		req.userId = userResult.userId;
		req.isAdmin = true;
		return next();
	};
}

export const requireAdminUser = createRequireAdminUserMiddleware();

/**
 * Creates an Express `isAdmin` middleware enforcing JWT authentication,
 * `x-admin-key` verification, and current database `User.isAdmin === true`.
 */
export function createIsAdminMiddleware(options: IsAdminOptions = {}) {
	return async function isAdminMiddleware(
		req: Request,
		res: Response,
		next: NextFunction,
	) {
		res.set('Cache-Control', 'no-store');
		const result = await verifyAdminAccess(req, options);
		if (!result.ok) {
			return res.status(result.status).json({
				status: 'error',
				message: result.message,
			});
		}

		req.userId = result.userId;
		req.isAdmin = true;
		return next();
	};
}

/**
 * Default Express middleware protecting admin endpoints. Works both after
 * `authMiddleware` and standalone.
 */
export const isAdmin = createIsAdminMiddleware();
