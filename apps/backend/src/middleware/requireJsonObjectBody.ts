import type { Request, Response, NextFunction } from 'express';

export function requireJsonObjectBody(
	req: Request,
	res: Response,
	next: NextFunction,
) {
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
}
