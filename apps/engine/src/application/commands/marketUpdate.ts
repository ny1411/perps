import type { ToEngine } from 'commons';
import { isPositiveDecimalString } from '../../domain/matching/bookHelpers';
import { orderbooks } from '../../domain/orderbook';
import { applyMarketIndexUpdate } from '../../domain/pricing/markPrice';

type UpdateMarket = Extract<ToEngine, { messageType: 'market_update' }>;

export async function handleMarketUpdate(
	message: UpdateMarket,
	options?: { isReplay?: boolean },
) {
	const existing = orderbooks.find(
		(book) => book.marketId === message.marketId,
	);
	if (!existing) return;

	if (
		message.isOracleHealthy === false ||
		!isPositiveDecimalString(message.indexPrice?.trim())
	) {
		existing.isOracleHealthy = false;
		return;
	}

	applyMarketIndexUpdate(existing, message.indexPrice, message.updatedAt, {
		fundingRate: message.fundingRate,
		isReplay: options?.isReplay,
	});
}
