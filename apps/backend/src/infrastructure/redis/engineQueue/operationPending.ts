import type { Response } from 'express';

export class OperationPendingError extends Error {
	constructor(public readonly operationId: string) {
		super('Operation is pending');
		this.name = 'OperationPendingError';
	}
}

export function respondIfOperationPending(
	res: Response,
	error: unknown,
): boolean {
	if (!(error instanceof OperationPendingError)) return false;
	res.status(202).json({
		status: 'pending',
		message: error.message,
		operationId: error.operationId,
	});
	return true;
}
