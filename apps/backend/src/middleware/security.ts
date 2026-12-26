import type { NextFunction, Request, Response } from 'express';

function getAllowedOrigins(): Set<string> {
	const raw = process.env.CORS_ORIGIN ?? '';
	const origins = raw
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean);
	return new Set(origins);
}

/**
 * Adds standard HTTP security headers to every backend response.
 */
export function securityHeaders(
	_req: Request,
	res: Response,
	next: NextFunction,
) {
	res.setHeader('X-Content-Type-Options', 'nosniff');
	res.setHeader('X-Frame-Options', 'DENY');
	res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
	next();
}

/**
 * Enforces an explicit origin allowlist when CORS_ORIGIN is configured.
 * When served same-origin behind NGINX, CORS_ORIGIN can remain unset.
 */
export function corsMiddleware(
	req: Request,
	res: Response,
	next: NextFunction,
) {
	const allowedOrigins = getAllowedOrigins();
	const origin = req.headers.origin;

	if (origin && allowedOrigins.has(origin)) {
		res.setHeader('Access-Control-Allow-Origin', origin);
		res.setHeader('Vary', 'Origin');
		res.setHeader(
			'Access-Control-Allow-Methods',
			'GET,POST,PUT,PATCH,DELETE,OPTIONS',
		);
		res.setHeader(
			'Access-Control-Allow-Headers',
			'Content-Type,token,x-admin-key',
		);
	}

	if (req.method === 'OPTIONS') {
		if (origin && !allowedOrigins.has(origin)) {
			return res.status(403).json({
				status: 'error',
				message: 'Origin not allowed',
			});
		}
		return res.sendStatus(204);
	}

	return next();
}
