import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';

export function authMiddleware(
	req: Request,
	res: Response,
	next: NextFunction,
) {
	const token = typeof req.headers.token === 'string' ? req.headers.token : null;

	if (!token) {
		return res.status(401).json({
			status: 'error',
			message: 'Unauthorized',
		});
	}

	try {
		const decoded = jwt.verify(
			token,
			process.env.PUBLIC_JWT_SECRET!,
		) as JwtPayload;

		if (decoded.userId) {
			req.userId = String(decoded.userId);
			return next();
		}

		return res.status(401).json({
			status: 'error',
			message: 'Unauthorized',
		});
	} catch (e) {
		return res.status(401).json({
			status: 'error',
			message: 'Unauthorized',
		});
	}
}
