
import { describe, expect, test } from 'bun:test';

import {
    matchLimitOrder,
    limitMatchMaker,
    type Orderbook,
    type OpenOrder,
} from '../src/matching';

function createOrder(
    userId: string,
    orderId: string,
    qty: string,
    filledQty = '0',
): OpenOrder {
    return {
        userId,
        originalOrderId: orderId,
        qty,
        filledQty,
    };
}

function createOrderbook(): Orderbook {
    return {
        bids: new Map(),
        asks: new Map(),
        lastTradedPrice: -1,
        marketId: 'market-1',
    };
}

function addAsk(
    book: Orderbook,
    price: string,
    orders: OpenOrder[],
) {
    book.asks.set(price, {
        availableQty: orders.reduce(
            (total, order) =>
                total +
                Number(order.qty) -
                Number(order.filledQty),
            0,
        ).toString(),
        openOrders: orders,
    });
}

function addBid(
    book: Orderbook,
    price: string,
    orders: OpenOrder[],
) {
    book.bids.set(price, {
        availableQty: orders.reduce(
            (total, order) =>
                total +
                Number(order.qty) -
                Number(order.filledQty),
            0,
        ).toString(),
        openOrders: orders,
    });
}

describe('Limit order matching', () => {
    test('matches a buy order against the lowest ask', () => {
        const book = createOrderbook();

        addAsk(book, '100', [
            createOrder('seller-1', 'sell-1', '2'),
        ]);

        const incoming = createOrder(
            'buyer-1',
            'buy-1',
            '2',
        );

        const result = matchLimitOrder(
            book,
            'buy',
            '100',
            incoming,
        );

        expect(result.status).toBe('Filled');
        expect(result.filledQty).toBe('2');
        expect(result.remainingQty).toBe('0');

        expect(result.fills).toHaveLength(1);
        expect(result.fills[0]!.price).toBe('100');
        expect(result.fills[0]!.qty).toBe('2');

        expect(book.asks.size).toBe(0);
        expect(book.lastTradedPrice).toBe(100);
    });

    test('matches a sell order against the highest bid', () => {
        const book = createOrderbook();

        addBid(book, '100', [
            createOrder('buyer-1', 'buy-1', '2'),
        ]);

        const incoming = createOrder(
            'seller-1',
            'sell-1',
            '2',
        );

        const result = matchLimitOrder(
            book,
            'sell',
            '100',
            incoming,
        );

        expect(result.status).toBe('Filled');
        expect(result.filledQty).toBe('2');
        expect(result.remainingQty).toBe('0');

        expect(result.fills[0]!.price).toBe('100');
        expect(book.bids.size).toBe(0);
    });

    test('respects price priority', () => {
        const book = createOrderbook();

        addAsk(book, '105', [
            createOrder('seller-1', 'sell-105', '1'),
        ]);

        addAsk(book, '100', [
            createOrder('seller-2', 'sell-100', '1'),
        ]);

        const incoming = createOrder(
            'buyer-1',
            'buy-1',
            '2',
        );

        const result = matchLimitOrder(
            book,
            'buy',
            '110',
            incoming,
        );

        expect(result.status).toBe('Filled');

        expect(
            result.fills.map((fill) => fill.price),
        ).toEqual(['100', '105']);
    });

    test('respects FIFO priority at the same price', () => {
        const book = createOrderbook();

        addAsk(book, '100', [
            createOrder('seller-1', 'first', '1'),
            createOrder('seller-2', 'second', '1'),
        ]);

        const incoming = createOrder(
            'buyer-1',
            'buy-1',
            '1',
        );

        const result = matchLimitOrder(
            book,
            'buy',
            '100',
            incoming,
        );

        expect(result.fills).toHaveLength(1);
        expect(result.fills[0]!.makerOrderId).toBe('first');

        const remaining = book.asks.get('100');

        expect(remaining?.openOrders).toHaveLength(1);
        expect(
            remaining?.openOrders[0]!.originalOrderId,
        ).toBe('second');
    });

    test('supports partial fills', () => {
        const book = createOrderbook();

        addAsk(book, '100', [
            createOrder('seller-1', 'sell-1', '2'),
        ]);

        const incoming = createOrder(
            'buyer-1',
            'buy-1',
            '5',
        );

        const result = matchLimitOrder(
            book,
            'buy',
            '100',
            incoming,
        );

        expect(result.status).toBe('PartiallyFilled');
        expect(result.filledQty).toBe('2');
        expect(result.remainingQty).toBe('3');

        const restingOrder = book.bids.get('100');

        expect(restingOrder).toBeDefined();
        expect(restingOrder!.availableQty).toBe('3');
        expect(restingOrder!.openOrders).toHaveLength(1);
    });

    test('does not match when prices do not cross', () => {
        const book = createOrderbook();

        addAsk(book, '110', [
            createOrder('seller-1', 'sell-1', '2'),
        ]);

        const incoming = createOrder(
            'buyer-1',
            'buy-1',
            '2',
        );

        const result = matchLimitOrder(
            book,
            'buy',
            '100',
            incoming,
        );

        expect(result.status).toBe('Open');
        expect(result.filledQty).toBe('0');
        expect(result.remainingQty).toBe('2');
        expect(result.fills).toHaveLength(0);

        expect(book.asks.has('110')).toBe(true);
        expect(book.bids.has('100')).toBe(true);
    });

    test('preserves partially filled maker orders', () => {
        const book = createOrderbook();

        addAsk(book, '100', [
            createOrder('seller-1', 'sell-1', '5'),
        ]);

        const incoming = createOrder(
            'buyer-1',
            'buy-1',
            '2',
        );

        const result = matchLimitOrder(
            book,
            'buy',
            '100',
            incoming,
        );

        expect(result.status).toBe('Filled');

        const remaining = book.asks.get('100');

        expect(remaining!.availableQty).toBe('3');
        expect(remaining!.openOrders[0]!.filledQty).toBe('2');
    });

    test('removes completely filled price levels', () => {
        const book = createOrderbook();

        addAsk(book, '100', [
            createOrder('seller-1', 'sell-1', '1'),
        ]);

        matchLimitOrder(
            book,
            'buy',
            '100',
            createOrder('buyer-1', 'buy-1', '1'),
        );

        expect(book.asks.has('100')).toBe(false);
    });

    test('does not match an empty price level', () => {
        const book = createOrderbook();

        book.asks.set('100', {
            availableQty: '0',
            openOrders: [],
        });

        const match = limitMatchMaker(
            book,
            'buy',
            '100',
        );

        expect(match).toBeUndefined();
    });

    test('updates last traded price after execution', () => {
        const book = createOrderbook();

        addAsk(book, '99.50', [
            createOrder('seller-1', 'sell-1', '1'),
        ]);

        matchLimitOrder(
            book,
            'buy',
            '100',
            createOrder('buyer-1', 'buy-1', '1'),
        );

        expect(book.lastTradedPrice).toBe(99.5);
    });
});
