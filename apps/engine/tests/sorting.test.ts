
import { describe, expect, test } from 'bun:test';
import { getSortedPrices } from '../src/domain/matching/bookHelpers';
import type { Bid } from '../src/domain/order.types';

function createLevels(prices: string[]): Map<string, Bid> {
    return new Map(
        prices.map((price) => [
            price,
            {
                availableQty: '1',
                openOrders: [],
            },
        ]),
    );
}

describe('Orderbook price sorting', () => {
    test('buy orders sort asks from lowest to highest', () => {
        const levels = createLevels([
            '105',
            '100',
            '110',
            '95',
        ]);

        expect(getSortedPrices(levels, 'buy')).toEqual([
            '95',
            '100',
            '105',
            '110',
        ]);
    });

    test('sell orders sort bids from highest to lowest', () => {
        const levels = createLevels([
            '95',
            '100',
            '110',
            '105',
        ]);

        expect(getSortedPrices(levels, 'sell')).toEqual([
            '110',
            '105',
            '100',
            '95',
        ]);
    });

    test('handles decimal prices correctly', () => {
        const levels = createLevels([
            '10.5',
            '10.25',
            '10.75',
            '10.1',
        ]);

        expect(getSortedPrices(levels, 'buy')).toEqual([
            '10.1',
            '10.25',
            '10.5',
            '10.75',
        ]);
    });

    test('handles empty orderbook', () => {
        expect(getSortedPrices(new Map(), 'buy')).toEqual([]);
    });
});
