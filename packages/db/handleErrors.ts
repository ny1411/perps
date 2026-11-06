import { Prisma } from './generated/prisma/client';

export function getPrismaErrorDetails(e: unknown) {
	if (e instanceof Prisma.PrismaClientKnownRequestError) {
		const code = (e as Prisma.PrismaClientKnownRequestError).code;
		switch (code) {
			case 'P1000':
				return {
					status: 'error',
					message: 'Database authentication failed',
				};
			case 'P1001':
			case 'P1002':
			case 'P1008':
			case 'P1017':
			case 'P2024':
				return {
					code: 503,
					message: 'Database is currently unavailable; retry later',
				};
			case 'P2002':
				return {
					code: 409,
					message: 'A record with these details already exists',
				};
			case 'P2003':
				return {
					code: 400,
					message: 'The request references a record that does not exist',
				};
			case 'P2025':
				return {
					code: 404,
					message: 'The requested record was not found',
				};
			case 'P2014':
				return {
					code: 400,
					message: 'The requested change violates a relation constraint',
				};
		}
	}
	if (e instanceof Prisma.PrismaClientInitializationError) {
		return {
			code: 503,
			message: 'Database could not be initialized; retry later',
		};
	}
	if (e instanceof Prisma.PrismaClientUnknownRequestError) {
		return {
			code: 500,
			message: 'An unknown database error occurred',
		};
	}

	return {
		code: 500,
		message: 'Database request failed',
	};
}
