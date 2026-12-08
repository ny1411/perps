import { ENGINE_COMMAND_DEADLINE_MS, type ToEngine } from 'commons';
import { orderbooks } from '../../domain/orderbook';

export function expirationReason(
	message: ToEngine,
	entryId: string,
	now: number,
): string | null {
	if (message.messageType === 'cancel_order') return null;
	if (message.messageType === 'market_update') {
		const tick = Date.parse(message.updatedAt);
		const previous = orderbooks.find(
			(book) => book.marketId === message.marketId,
		)?.lastIndexUpdatedAt;
		if (
			!Number.isFinite(tick) ||
			tick > now ||
			now - tick >= ENGINE_COMMAND_DEADLINE_MS
		) {
			return 'Operation expired';
		}
		if (previous != null && tick <= previous)
			return 'Out-of-order oracle update';
		return null;
	}
	// Old producers have no envelope. Redis's enqueue timestamp provides a safe fallback.
	const submitted =
		message.submittedAt === undefined
			? Number(entryId.split('-')[0])
			: Number(message.submittedAt);
	const deadline =
		message.expiresAt === undefined
			? submitted + ENGINE_COMMAND_DEADLINE_MS
			: Number(message.expiresAt);
	if (
		!Number.isFinite(submitted) ||
		submitted > now ||
		!Number.isFinite(deadline) ||
		deadline > submitted + ENGINE_COMMAND_DEADLINE_MS ||
		now >= deadline
	) {
		return 'Operation expired';
	}
	return null;
}
