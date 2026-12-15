import type { ToEngine } from 'commons';
import { isPositiveDecimalString } from '../../domain/matching/bookHelpers';
import {
	INSURANCE_FUND_USER_ID,
	balances,
	orderbooks,
	positions,
} from '../../domain/orderbook';
import { applyMarketIndexUpdate } from '../../domain/pricing/markPrice';
import { runMarketRiskEngine } from '../../domain/risk/liquidation';
import { publisher } from '../../infrastructure/redis/client';
import { publishTradeFills } from '../../infrastructure/redis/clientWebSocketsPublisher';
import { Money } from '../../utils/money';
import { processClientWebSocketBalanceMessage } from '../processClientWebSocketBalanceMessage';

type UpdateMarket = Extract<ToEngine, { messageType: 'market_update' }> & {
	loopbackId?: string;
};

export async function handleMarketUpdate(message: UpdateMarket) {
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

	const marketUsersBefore = new Set<string>();
	for (const pos of positions.values()) {
		if (
			pos.marketId === existing.marketId &&
			pos.userId !== INSURANCE_FUND_USER_ID
		) {
			marketUsersBefore.add(pos.userId);
		}
	}

	const result = applyMarketIndexUpdate(
		existing,
		message.indexPrice,
		message.updatedAt,
		{
			fundingRate: message.fundingRate,
		},
	);

	const parsedTs = Date.parse(message.updatedAt);
	const tickMs = Number.isFinite(parsedTs)
		? parsedTs
		: (existing.lastIndexUpdatedAt ?? Date.now());

	const riskResult = runMarketRiskEngine(existing, result.markPrice, tickMs);

	const touchedUsers = new Set<string>(riskResult.touchedUsers);
	if (result.fundingSettled) {
		for (const uid of marketUsersBefore) {
			touchedUsers.add(uid);
		}
	}

	const balanceUpdates: Record<string, string> = {};
	for (const userId of touchedUsers) {
		if (userId === INSURANCE_FUND_USER_ID) continue;
		const b = balances.get(userId);
		if (!b) continue;
		balanceUpdates[userId] = new Money(b.available).plus(b.locked).toFixed();
	}

	if (result.fundingSettled) {
		console.log('Funding boundary settled', result.fundingSettled);
	} else if (result.fundingSkipped) {
		console.warn('Skipped missed funding settlement due to oracle gap > 60s', {
			marketId: existing.marketId,
			symbol: existing.symbol,
			updatedAt: message.updatedAt,
		});
	}

	if (riskResult.bookFills.length > 0) {
		await publishTradeFills(riskResult.bookFills);
	}

	if (Object.keys(balanceUpdates).length > 0) {
		await publisher.xAdd('to-backend', '*', {
			loopbackId: message.loopbackId ?? '',
			status: 'accepted',
			balanceUpdates: JSON.stringify(balanceUpdates),
		});

		for (const userId in balanceUpdates) {
			await processClientWebSocketBalanceMessage(userId);
		}
	}
}
