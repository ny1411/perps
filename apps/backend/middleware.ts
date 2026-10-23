import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';

export function authMiddleware(
	req: Request,
	res: Response,
	next: NextFunction,
) {
	const token = req.headers.token as string;

	try {
		const decoded = jwt.verify(
			token,
			process.env.PUBLIC_JWT_SECRET!,
		) as JwtPayload;

		if (decoded.userId) {
			req.userId = String(decoded.userId);
			next();
		} else {
			return res.status(403).json({
				status: 'error',
				message: 'Incorrect token',
			});
		}
	} catch (e) {
		console.error('Authentication failed:', e);
		return res.status(500).json({
			status: 'error',
			message: 'Internal Server Error',
		});
	}
}
