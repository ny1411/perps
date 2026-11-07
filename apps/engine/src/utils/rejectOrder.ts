import { publisher } from '../infrastructure/redis/client';

export const rejectOrder = (reason: string, loopbackId: string) =>
	publisher.xAdd('to-backend', '*', {
		loopbackId: loopbackId,
		status: 'rejected',
		message: reason,
	});
