import { beforeEach, describe, expect, test } from 'bun:test';

import { matchLimitOrder } from '../src/domain/matching/limitMatching';
import { getLimitOrderReservePlan } from '../src/domain/matching/marginPlanning';
import {
	getMarketExecutableQty,
	matchMarketOrder,
} from '../src/domain/matching/marketMatching';
import type { Orderbook } from '../src/domain/order.types';
import {
	balances,
	fillsByMarket,
	getPositionKey,
	orderbooks,
	positions,
} from '../src/domain/orderbook';
import { getOpenPositionsByUser, getUserOpenPositions } from '../src/domain/positions';
import { maxFeeRate, settleFills } from '../src/domain/settlements';
import { Money } from '../src/utils/money';

function resetEngineState(): Orderbook {
	orderbooks.length = 0;
	balances.clear();
	positions.clear();
	fillsByMarket.clear();

	const book: Orderbook = {
		bids: new Map(),
		asks: new Map(),
		lastTradedPrice: -1,
		markPrice: '100',
		indexPrice: '100',
		isOracleHealthy: true,
		lastIndexUpdatedAt: Date.now(),
		lastLiveReceiptMs: Date.now(),
		fundingRate: '0',
		fundingPeriodHours: 1,
		biasSamples: [],
		marketId: 'market-1',
		symbol: 'SOL_USDC',
	};
	orderbooks.push(book);
	return book;
}

describe('Settlements, positions, and matching fixes', () => {
	beforeEach(() => {
		resetEngineState();
	});

	test('market sweep keeps initial priceBound fixed even after best level is consumed', async () => {
		const book = orderbooks[0]!;
		book.markPrice = '100.5';
		book.indexPrice = '100.5';
		book.isOracleHealthy = true;

		balances.set('maker-1', { available: '0', locked: '1000' });
		balances.set('maker-2', { available: '0', locked: '1000' });
		balances.set('taker-1', { available: '1000', locked: '0' });

		book.bids.set('100', {
			availableQty: '1',
			openOrders: [
				{
					userId: 'maker-bid',
					originalOrderId: 'b-1',
					qty: '1',
					filledQty: '0',
					leverage: '10',
					initialMargin: '10',
					remainingMargin: '10',
				},
			],
		});
		// Authoritative markPrice = 100.5 -> +2.5% bound = 103.0125.
		// Even after filling 101, 103.5 must still NOT execute under the initial markPrice bound.
		book.asks.set('101', {
			availableQty: '1',
			openOrders: [
				{
					userId: 'maker-1',
					originalOrderId: 'a-1',
					qty: '1',
					filledQty: '0',
					leverage: '10',
					initialMargin: '10.1',
					remainingMargin: '10.1',
				},
			],
		});
		book.asks.set('103.5', {
			availableQty: '1',
			openOrders: [
				{
					userId: 'maker-2',
					originalOrderId: 'a-2',
					qty: '1',
					filledQty: '0',
					leverage: '10',
					initialMargin: '10.35',
					remainingMargin: '10.35',
				},
			],
		});

		const execQty = getMarketExecutableQty(book, 'buy', '1000', '10', 'taker-1');
		expect(execQty.toFixed()).toBe('1');

		const res = await matchMarketOrder(
			book,
			'buy',
			{
				userId: 'taker-1',
				originalOrderId: 't-1',
				qty: '2',
				filledQty: '0',
				leverage: '10',
			},
			balances.get('taker-1')!,
			'10',
			'ioc',
		);

		expect(res.filledQty).toBe('1');
		expect(res.fills).toHaveLength(1);
		expect(res.fills![0]!.price).toBe('101');
	});

	test('getLimitOrderReservePlan exempts pure close up to uncommitted opposite position qty', () => {
		const book = orderbooks[0]!;
		positions.set(getPositionKey('user-1', book.marketId), {
			userId: 'user-1',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'long',
			qty: '2',
			entryPrice: '100',
			margin: '20',
			leverage: '10',
			realizedPnl: '0',
		});

		// Resting sell order already commits 1.5 qty of the 2 qty long position
		book.asks.set('110', {
			availableQty: '1.5',
			openOrders: [
				{
					userId: 'user-1',
					originalOrderId: 'rest-sell-1',
					qty: '1.5',
					filledQty: '0',
					leverage: '10',
					initialMargin: '16.5',
					remainingMargin: '16.5',
				},
			],
		});

		// Uncommitted close qty is 0.5, so selling 1.5 splits into 0.5 close + 1.0 open
		const plan = getLimitOrderReservePlan(
			book,
			'user-1',
			'sell',
			'105',
			'1.5',
			'10',
			maxFeeRate,
		);

		expect(plan.closeLegQty.toFixed()).toBe('0.5');
		expect(plan.openLegQty.toFixed()).toBe('1');
	});

	test('settles close, flip, weighted entry leverage, and fees accurately', async () => {
		const book = orderbooks[0]!;
		balances.set('maker', { available: '100', locked: '0' });
		balances.set('taker', { available: '100', locked: '0' });

		// Maker places ask 1 @ 100 (10x)
		const makerMargin = new Money('10');
		const makerFeeRes = new Money('100').times(maxFeeRate);
		balances.get('maker')!.available = new Money('100')
			.minus(makerMargin)
			.minus(makerFeeRes)
			.toFixed();
		balances.get('maker')!.locked = makerMargin.plus(makerFeeRes).toFixed();

		await matchLimitOrder(
			book,
			'sell',
			'100',
			{
				userId: 'maker',
				originalOrderId: 'm-1',
				qty: '1',
				filledQty: '0',
				leverage: '10',
				initialMargin: makerMargin.toFixed(),
				remainingMargin: makerMargin.toFixed(),
				initialFeeReserve: makerFeeRes.toFixed(),
				remainingFeeReserve: makerFeeRes.toFixed(),
			},
			'gtc',
		);

		// Taker market buys 1 @ 100 (10x)
		const res1 = await matchMarketOrder(
			book,
			'buy',
			{
				userId: 'taker',
				originalOrderId: 't-1',
				qty: '1',
				filledQty: '0',
				leverage: '10',
			},
			balances.get('taker')!,
			'10',
			'ioc',
		);
		settleFills(book, res1.fills!);

		const takerPos = positions.get(getPositionKey('taker', book.marketId))!;
		expect(takerPos.side).toBe('long');
		expect(takerPos.qty).toBe('1');
		expect(takerPos.entryPrice).toBe('100');
		expect(takerPos.margin).toBe('10');
		expect(balances.get('taker')!.locked).toBe('10');
		expect(balances.get('taker')!.available).toBe('89.95'); // 100 - 10 margin - 0.05 taker fee

		// Update markPrice to 200 and add ask 1 @ 200 (10x) -> test increasing taker long
		book.markPrice = '200';
		book.asks.set('200', {
			availableQty: '1',
			openOrders: [
				{
					userId: 'maker',
					originalOrderId: 'm-2',
					qty: '1',
					filledQty: '0',
					leverage: '10',
					initialMargin: '20',
					remainingMargin: '20',
					initialFeeReserve: '0.1',
					remainingFeeReserve: '0.1',
				},
			],
		});
		balances.get('maker')!.locked = new Money(balances.get('maker')!.locked)
			.plus('20.1')
			.toFixed();
		balances.get('maker')!.available = new Money(
			balances.get('maker')!.available,
		)
			.minus('20.1')
			.toFixed();

		const res2 = await matchMarketOrder(
			book,
			'buy',
			{
				userId: 'taker',
				originalOrderId: 't-2',
				qty: '1',
				filledQty: '0',
				leverage: '10',
			},
			balances.get('taker')!,
			'10',
			'ioc',
		);
		settleFills(book, res2.fills!);

		const increased = positions.get(getPositionKey('taker', book.marketId))!;
		expect(increased.qty).toBe('2');
		expect(increased.entryPrice).toBe('150');
		expect(increased.margin).toBe('30');
		// leverage = weightedEntry (150) * qty (2) / margin (30) = 10
		expect(increased.leverage).toBe('10');
		expect(fillsByMarket.get(book.marketId)).toHaveLength(2);
	});

	test('toEnginePosition handles empty/whitespace markPrice safely without throwing', () => {
		const book = orderbooks[0]!;
		book.markPrice = '   ';
		book.lastTradedPrice = 120;

		positions.set(getPositionKey('u1', book.marketId), {
			userId: 'u1',
			marketId: book.marketId,
			symbol: book.symbol,
			side: 'long',
			qty: '2',
			entryPrice: '100',
			margin: '20',
			leverage: '10',
			realizedPnl: '0',
		});

		const list = getUserOpenPositions('u1');
		expect(list).toHaveLength(1);
		expect(list[0]!.markPrice).toBe('120');
		expect(list[0]!.unrealizedPnl).toBe('40');

		book.markPrice = '';
		book.lastTradedPrice = -1;
		const byUser = getOpenPositionsByUser();
		expect(byUser.get('u1')![0]!.markPrice).toBeNull();
		expect(byUser.get('u1')![0]!.unrealizedPnl).toBe('0');
	});
});
