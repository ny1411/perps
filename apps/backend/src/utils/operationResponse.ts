import type { EngineReply, ToEngine } from 'commons';
import { differenceOf, isLessThan, isZero } from './money';

// Status polling and the original HTTP request report the same business outcome.
export function operationResponse(command: ToEngine, reply: EngineReply) {
	if (reply.status !== 'accepted') {
		return {
			status: 'error',
			message: reply.message ?? 'Engine rejected the operation',
			code: reply.code,
		};
	}
	if (command.messageType === 'create_order' && reply.result) {
		const filled = reply.result.filledQty;
		const partial = isLessThan(filled, command.qty) && !isZero(filled);
		return {
			status: 'success',
			message: partial
				? 'Order accepted, but not filled completely'
				: isZero(filled)
					? reply.result.status === 'Open'
						? 'Order placed, waiting for a matching order'
						: 'No quantity filled; order closed without execution'
					: 'Order filled completely',
			orderId: reply.orderId,
			orderStatus: reply.result.status,
			filledQty: filled,
			initialMargin: reply.initialMargin,
			remainingQty: differenceOf(command.qty, filled),
		};
	}
	if (command.messageType === 'onramp')
		return { status: 'success', message: 'Balance deposited successfully' };
	if (command.messageType === 'cancel_order')
		return { status: 'success', message: 'Order deleted successfully' };
	if (command.messageType === 'create_market')
		return {
			status: 'success',
			message: 'Market initialized in engine',
			marketId: command.marketId,
		};
	return { ...reply, status: 'success' };
}
