import type { ToEngine } from 'commons';

import { Money } from '../../utils/money';
import { rejectOrder } from '../../utils/rejectOrder';
import type { MatchFill, OpenOrder, Orderbook } from '../../domain/order.types';
import {
	INSURANCE_FUND_USER_ID,
	balances,
	orderbooks,
} from '../../domain/orderbook';
import { publisher } from '../../infrastructure/redis/client';
import { publishTradeFills } from '../../infrastructure/redis/clientWebSocketsPublisher';
import { settleFills } from '../../domain/settlements';
import { getUserFeeRates } from '../../domain/fees';
import { getLimitOrderReservePlan } from '../../domain/matching/marginPlanning';
import { matchLimitOrder } from '../../domain/matching/limitMatching';
import { matchMarketOrder } from '../../domain/matching/marketMatching';
import { DEFAULT_MAX_LEVERAGE } from '../../domain/pricing/funding';
import {
	getEngineFreezeReason,
	resolveEffectiveMarkPrice,
} from '../../domain/pricing/markPrice';
import { runMarketRiskEngine } from '../../domain/risk/liquidation';

type createOrderMessage = Extract<ToEngine, { messageType: 'create_order' }> & {
	loopbackId: string;
};

function runPostFillRiskChecks(
	orderbook: Orderbook,
	fills: MatchFill[],
	balanceUpdates: Record<string, string>,
	isReplay: boolean,
): MatchFill[] {
	if (fills.length === 0) return fills;
	const markPrice = resolveEffectiveMarkPrice(orderbook);
	if (!markPrice) return fills;

	const tickMs = fills[fills.length - 1]!.timestamp;
	const riskResult = runMarketRiskEngine(orderbook, markPrice, tickMs, {
		isReplay,
		reason: 'order_fill',
	});

	for (const userId of riskResult.touchedUsers) {
		if (userId === INSURANCE_FUND_USER_ID) continue;
		const b = balances.get(userId);
		if (!b) continue;
		balanceUpdates[userId] = new Money(b.available).plus(b.locked).toFixed();
	}

	return riskResult.bookFills.length > 0
		? [...fills, ...riskResult.bookFills]
		: fills;
}

export async function handleCreateOrder(
	message: createOrderMessage,
	options?: { isReplay?: boolean },
) {
	console.log('Engine is creating order');
	const { loopbackId } = message;
	const isReplay = options?.isReplay === true;

	const positiveDecimalCheck = (value: unknown): value is string =>
		typeof value === 'string' &&
		/^\d+(\.\d+)?$/.test(value) &&
		new Money(value).gt(0);

	// find the orderbook from a specific market
	const orderbook = orderbooks.find(
		(book) => book.marketId === message.marketId,
	);

	if (!orderbook) {
		if (!isReplay) {
			await rejectOrder('Market not found in engine', loopbackId);
		}
		return;
	}

	const freezeReason = getEngineFreezeReason({ isReplay });
	if (freezeReason) {
		if (!isReplay) {
			await rejectOrder(freezeReason, loopbackId);
		}
		return;
	}

	switch (message.type) {
		case 'limit': {
			console.log('Inside limit order');
			const maxLeverage = orderbook.maxLeverage ?? DEFAULT_MAX_LEVERAGE;
			if (
				message.type !== 'limit' ||
				(message.side !== 'buy' && message.side !== 'sell') ||
				!positiveDecimalCheck(message.price) ||
				!positiveDecimalCheck(message.qty) ||
				!positiveDecimalCheck(message.leverage) ||
				new Money(message.leverage).lt(1) || // check leverage < 1
				new Money(message.leverage).gt(maxLeverage) ||
				(message.time_in_force !== 'gtc' &&
					message.time_in_force !== 'ioc' &&
					message.time_in_force !== 'fok')
			) {
				if (!isReplay) {
					await rejectOrder('Enter valid details', loopbackId);
				}
				return;
			}

			const normalizedLimitPrice = new Money(message.price);
			const normalizedQty = new Money(message.qty);
			const userFeeRates = getUserFeeRates(message.userId);
			const reserveFeeRate =
				message.time_in_force === 'gtc'
					? userFeeRates.restingOrderReserveFeeRate
					: userFeeRates.maxFeeRate;

			const { openLegQty, extraMargin, extraFee } = getLimitOrderReservePlan(
				orderbook,
				message.userId,
				message.side,
				normalizedLimitPrice.toFixed(),
				normalizedQty.toFixed(),
				message.leverage,
				reserveFeeRate,
				userFeeRates.takerFeeRate,
			);

			// reserve upfront margin + fee for the opening portion (closing releases existing margin)
			const initialMargin = openLegQty.gt(0)
				? normalizedLimitPrice
						.times(openLegQty)
						.div(message.leverage)
						.toDecimalPlaces(20, Money.ROUND_UP)
				: new Money(0);
			const initialFeeReserve = openLegQty.gt(0)
				? normalizedLimitPrice
						.times(openLegQty)
						.times(reserveFeeRate)
						.toDecimalPlaces(20, Money.ROUND_UP)
				: new Money(0);

			const totalUpfrontReserve = initialMargin.plus(initialFeeReserve);
			const totalRequiredAvailable = totalUpfrontReserve
				.plus(extraMargin)
				.plus(extraFee);

			const balance = balances.get(message.userId);
			if (
				!balance ||
				(openLegQty.gt(0)
					? new Money(balance.available).lt(totalRequiredAvailable)
					: new Money(balance.available).lt(0))
			) {
				if (!isReplay) {
					await rejectOrder('Insufficient available balance', loopbackId);
				}
				return;
			}

			console.log('Sufficient balance');

			const incoming: OpenOrder = {
				userId: message.userId,
				originalOrderId: message.orderId,
				qty: normalizedQty.toFixed(),
				filledQty: '0',
				initialMargin: initialMargin.toFixed(),
				remainingMargin: initialMargin.toFixed(),
				initialFeeReserve: initialFeeReserve.toFixed(),
				remainingFeeReserve: initialFeeReserve.toFixed(),
				leverage: message.leverage,
			};

			// Reserve margin + fee once before matching; extra crossing cost stays in available until settleFills
			balance.available = new Money(balance.available)
				.minus(totalUpfrontReserve)
				.toFixed();

			balance.locked = new Money(balance.locked)
				.plus(totalUpfrontReserve)
				.toFixed();

			console.log('Started orders matchmaking');

			const result: {
				error?: string;
				orderId: string;
				status: string;
				filledQty: string;
				remainingQty: string;
				fills?: MatchFill[];
			} = await matchLimitOrder(
				orderbook,
				message.side,
				normalizedLimitPrice.toFixed(),
				incoming,
				message.time_in_force,
			);
			if ('error' in result && result.error) {
				balance.locked = new Money(balance.locked)
					.minus(totalUpfrontReserve)
					.toFixed();
				balance.available = new Money(balance.available)
					.plus(totalUpfrontReserve)
					.toFixed();
				if (!isReplay) {
					await rejectOrder(result.error, loopbackId);
				}
				return;
			}

			const { balanceUpdates } = settleFills(orderbook, result.fills ?? [], {
				isReplay,
			});

			if (message.time_in_force === 'ioc') {
				const remainingReserve = new Money(
					incoming.remainingMargin ?? '0',
				).plus(incoming.remainingFeeReserve ?? '0');
				if (remainingReserve.gt(0)) {
					balance.locked = new Money(balance.locked)
						.minus(remainingReserve)
						.toFixed();
					balance.available = new Money(balance.available)
						.plus(remainingReserve)
						.toFixed();
					incoming.remainingMargin = '0';
					incoming.remainingFeeReserve = '0';
				}
			}

			const allFills = runPostFillRiskChecks(
				orderbook,
				result.fills ?? [],
				balanceUpdates,
				isReplay,
			);

			if (!isReplay) {
				await publishTradeFills(allFills);

				await publisher.xAdd('to-backend', '*', {
					loopbackId,
					status: 'accepted',
					orderId: message.orderId,
					initialMargin: initialMargin.toFixed(),
					result: JSON.stringify(result),
					balanceUpdates: JSON.stringify(balanceUpdates),
				});
			}

			break;
		}

		case 'market': {
			console.log('Inside market order');

			const maxLeverage = orderbook.maxLeverage ?? DEFAULT_MAX_LEVERAGE;
			if (
				message.type !== 'market' ||
				(message.side !== 'buy' && message.side !== 'sell') ||
				!positiveDecimalCheck(message.qty) ||
				!positiveDecimalCheck(message.leverage) ||
				new Money(message.leverage).lt(1) || // check leverage < 1
				new Money(message.leverage).gt(maxLeverage) ||
				(message.time_in_force !== 'ioc' && message.time_in_force !== 'fok')
			) {
				if (!isReplay) {
					await rejectOrder('Enter valid details', loopbackId);
				}
				return;
			}

			const balance = balances.get(message.userId);
			if (!balance || new Money(balance.available).lt(0)) {
				if (!isReplay) {
					await rejectOrder('User balance not available', loopbackId);
				}
				return;
			}

			const incoming: OpenOrder = {
				userId: message.userId,
				originalOrderId: message.orderId,
				qty: new Money(message.qty).toFixed(),
				filledQty: '0',
				leverage: message.leverage,
			};

			const userFeeRates = getUserFeeRates(message.userId);
			console.log('Started orders matchmaking');

			const result: {
				error?: string;
				orderId: string;
				status: string;
				filledQty: string;
				remainingQty: string;
				fills?: MatchFill[];
				initialMargin?: string;
			} = await matchMarketOrder(
				orderbook,
				message.side,
				incoming,
				balance,
				message.leverage,
				message.time_in_force,
				userFeeRates.takerFeeRate,
			);
			if ('error' in result && result.error) {
				if (!isReplay) {
					await rejectOrder(result.error, loopbackId);
				}
				return;
			}

			const { balanceUpdates } = settleFills(orderbook, result.fills ?? [], {
				isReplay,
			});
			const allFills = runPostFillRiskChecks(
				orderbook,
				result.fills ?? [],
				balanceUpdates,
				isReplay,
			);

			if (!isReplay) {
				await publishTradeFills(allFills);

				await publisher.xAdd('to-backend', '*', {
					loopbackId,
					status: 'accepted',
					orderId: message.orderId,
					initialMargin: result.initialMargin ?? '0',
					result: JSON.stringify(result),
					balanceUpdates: JSON.stringify(balanceUpdates),
				});
			}
			break;
		}

		default: {
			if (!isReplay) {
				await rejectOrder('Unsupported order type', loopbackId);
			}
			break;
		}
	}
}
