import { describe, expect, test } from 'bun:test';
import {
	calculateRefillAmount,
	chooseNextSkewMode,
	diffOrderLadder,
	generateQuoteLadder,
	planTakerOrder,
} from '../src/strategy';

function createSeededRng(seed = 42): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 0x100000000;
	};
}

describe('Bot market-making strategy helpers', () => {
	test('generateQuoteLadder creates 7 distinct non-crossing bids and asks around markPrice across price scales', () => {
		for (const markPrice of [0.15, 60.42, 92_500]) {
			const rng = createSeededRng(101);
			const bids = generateQuoteLadder({
				markPrice,
				side: 'buy',
				count: 7,
				skew: 'symmetric',
				baseNotionalUsd: 250,
				maxDeviationPct: 0.02,
				rng,
			});
			const asks = generateQuoteLadder({
				markPrice,
				side: 'sell',
				count: 7,
				skew: 'symmetric',
				baseNotionalUsd: 250,
				maxDeviationPct: 0.02,
				rng,
			});

			expect(bids).toHaveLength(7);
			expect(asks).toHaveLength(7);

			for (let i = 0; i < 7; i += 1) {
				const bid = bids[i]!;
				const ask = asks[i]!;
				expect(bid.priceNum).toBeLessThan(markPrice);
				expect(ask.priceNum).toBeGreaterThan(markPrice);
				expect(bid.qtyNum).toBeGreaterThan(0);
				expect(ask.qtyNum).toBeGreaterThan(0);
				expect(Math.abs(bid.priceNum - markPrice) / markPrice).toBeLessThanOrEqual(0.0205);
				expect(Math.abs(ask.priceNum - markPrice) / markPrice).toBeLessThanOrEqual(0.0205);

				if (i > 0) {
					expect(bid.priceNum).toBeLessThan(bids[i - 1]!.priceNum);
					expect(ask.priceNum).toBeGreaterThan(asks[i - 1]!.priceNum);
				}
			}
		}
	});

	test('positive and negative skew modes bias total resting depth and spread while keeping 7 levels per side', () => {
		const sampleDepth = (skew: 'symmetric' | 'positive' | 'negative') => {
			let bidQtySum = 0;
			let askQtySum = 0;
			let bidSpreadSum = 0;
			let askSpreadSum = 0;
			const markPrice = 100;

			for (let i = 0; i < 20; i += 1) {
				const rng = createSeededRng(1000 + i);
				const bids = generateQuoteLadder({
					markPrice,
					side: 'buy',
					count: 7,
					skew,
					baseNotionalUsd: 250,
					maxDeviationPct: 0.02,
					rng,
				});
				const asks = generateQuoteLadder({
					markPrice,
					side: 'sell',
					count: 7,
					skew,
					baseNotionalUsd: 250,
					maxDeviationPct: 0.02,
					rng,
				});
				expect(bids).toHaveLength(7);
				expect(asks).toHaveLength(7);

				bidQtySum += bids.reduce((acc, l) => acc + l.qtyNum, 0);
				askQtySum += asks.reduce((acc, l) => acc + l.qtyNum, 0);
				bidSpreadSum += markPrice - bids[0]!.priceNum;
				askSpreadSum += asks[0]!.priceNum - markPrice;
			}
			return { bidQtySum, askQtySum, bidSpreadSum, askSpreadSum };
		};

		const pos = sampleDepth('positive');
		expect(pos.bidQtySum).toBeGreaterThan(pos.askQtySum * 4.0);
		expect(pos.bidSpreadSum).toBeLessThan(pos.askSpreadSum);

		const neg = sampleDepth('negative');
		expect(neg.askQtySum).toBeGreaterThan(neg.bidQtySum * 4.0);
		expect(neg.askSpreadSum).toBeLessThan(neg.bidSpreadSum);
	});

	test('diffOrderLadder cancels crossed/excess orders immediately and avoids churn when 1 level is filled', () => {
		const markPrice = 100;
		const target = generateQuoteLadder({
			markPrice,
			side: 'buy',
			count: 7,
			skew: 'symmetric',
			baseNotionalUsd: 250,
			maxDeviationPct: 0.02,
			rng: createSeededRng(7),
		});

		// Simulate level 0 filled, levels 1..6 resting, plus 1 crossed bid at 100.5
		const existing = [
			{
				orderId: 'crossed-1',
				marketId: 'mkt-1',
				symbol: 'SOL_USDC',
				side: 'buy' as const,
				price: '100.5',
				qty: '2',
				filledQty: '0',
				remainingQty: '2',
				leverage: '5',
				status: 'Open' as const,
			},
			...target.slice(1).map((lvl, idx) => ({
				orderId: `ok-${idx}`,
				marketId: 'mkt-1',
				symbol: 'SOL_USDC',
				side: 'buy' as const,
				price: lvl.price,
				qty: lvl.qty,
				filledQty: '0',
				remainingQty: lvl.qty,
				leverage: '5',
				status: 'Open' as const,
			})),
		];

		const diff = diffOrderLadder({
			existingOrders: existing,
			targetLadder: target,
			side: 'buy',
			markPrice,
			repriceThresholdBps: 15,
			maxRequotes: 2,
		});

		expect(diff.immediateCancelOrderIds).toEqual(['crossed-1']);
		expect(diff.driftedCancelOrderIds).toEqual([]);
		expect(diff.missingCount).toBe(1);
	});

	test('planTakerOrder sweeps 1 to 3 in-band levels within mark-price bounds and refuses spiked books', () => {
		const rng = createSeededRng(55);
		const safeOrder = planTakerOrder({
			markPrice: 100,
			bestBid: { price: 99.9, size: 3.5 },
			bestAsk: { price: 100.1, size: 4.0 },
			bidLevels: [
				{ price: 99.9, size: 3.5 },
				{ price: 99.7, size: 4.5 },
				{ price: 99.5, size: 5.0 },
			],
			askLevels: [
				{ price: 100.1, size: 4.0 },
				{ price: 100.3, size: 4.5 },
				{ price: 100.5, size: 5.0 },
			],
			skew: 'symmetric',
			maxTakerDeviationPct: 0.018,
			rng,
		});
		expect(safeOrder).not.toBeNull();
		expect(safeOrder!.timeInForce).toBe('ioc');
		const maxThreeLevelSize = safeOrder!.takerSide === 'buy' ? 13.5 : 13.0;
		const level1Size = safeOrder!.takerSide === 'buy' ? 4.0 : 3.5;
		expect(Number(safeOrder!.qty)).toBeGreaterThanOrEqual(level1Size * 0.8);
		expect(Number(safeOrder!.qty)).toBeLessThanOrEqual(
			Math.min(maxThreeLevelSize, level1Size * 2.5),
		);

		// Confirm multi-level sweep picks > 100% of level 1 across samples
		let sawMultiLevel = false;
		for (let i = 0; i < 15; i += 1) {
			const sample = planTakerOrder({
				markPrice: 100,
				bestBid: { price: 99.9, size: 2.0 },
				bestAsk: { price: 100.1, size: 2.0 },
				bidLevels: [
					{ price: 99.9, size: 2.0 },
					{ price: 99.7, size: 2.0 },
					{ price: 99.5, size: 2.0 },
				],
				askLevels: [
					{ price: 100.1, size: 2.0 },
					{ price: 100.3, size: 2.0 },
					{ price: 100.5, size: 2.0 },
				],
				skew: 'positive',
				maxTakerDeviationPct: 0.018,
				rng: createSeededRng(200 + i),
			});
			if (sample && Number(sample.qty) > 2.0) {
				sawMultiLevel = true;
				break;
			}
		}
		expect(sawMultiLevel).toBe(true);

		// Outside 1.8% spike guard on both sides -> refuses to trade
		const spiked = planTakerOrder({
			markPrice: 100,
			bestBid: { price: 97.0, size: 10 },
			bestAsk: { price: 103.0, size: 10 },
			skew: 'symmetric',
			maxTakerDeviationPct: 0.018,
			rng,
		});
		expect(spiked).toBeNull();
	});

	test('calculateRefillAmount initializes at 100,000 and tops up when balance falls below 50,000', () => {
		expect(calculateRefillAmount(0, 0, 100_000, 50_000)).toBe('100000');
		expect(calculateRefillAmount(75_000, 10_000, 100_000, 50_000)).toBeNull();
		expect(calculateRefillAmount(42_000, 5_000, 100_000, 50_000)).toBe('58000');
		expect(calculateRefillAmount(48_000, 52_000, 100_000, 50_000)).toBe('52000');
	});

	test('chooseNextSkewMode rotates among symmetric, positive, and negative', () => {
		const rng = createSeededRng(12);
		const first = chooseNextSkewMode(null, rng);
		const second = chooseNextSkewMode(first, rng);
		expect(['symmetric', 'positive', 'negative']).toContain(first);
		expect(second).not.toBe(first);
	});
});
