
import { describe, expect, test } from 'bun:test';
import Decimal from 'decimal.js';

const Money = Decimal.clone({ precision: 40 });

function positiveDecimalCheck(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        /^\d+(\.\d+)?$/.test(value) &&
        new Money(value).gt(0)
    );
}

function addDecimalStrings(a: string, b: string) {
    return new Money(a).plus(b).toFixed();
}

describe('Decimal utilities', () => {
    describe('positiveDecimalCheck', () => {
        test('accepts positive integers', () => {
            expect(positiveDecimalCheck('100')).toBe(true);
        });

        test('accepts positive decimal strings', () => {
            expect(positiveDecimalCheck('10.25')).toBe(true);
        });

        test('rejects zero', () => {
            expect(positiveDecimalCheck('0')).toBe(false);
        });

        test('rejects negative numbers', () => {
            expect(positiveDecimalCheck('-10')).toBe(false);
        });

        test('rejects empty strings', () => {
            expect(positiveDecimalCheck('')).toBe(false);
        });

        test('rejects strings with characters', () => {
            expect(positiveDecimalCheck('10abc')).toBe(false);
        });

        test('rejects scientific notation', () => {
            expect(positiveDecimalCheck('1e5')).toBe(false);
        });

        test('rejects numbers instead of strings', () => {
            expect(positiveDecimalCheck(100)).toBe(false);
        });

        test('rejects NaN', () => {
            expect(positiveDecimalCheck('NaN')).toBe(false);
        });
    });

    describe('addDecimalStrings', () => {
        test('adds integers', () => {
            expect(addDecimalStrings('100', '200')).toBe('300');
        });

        test('adds decimals', () => {
            expect(addDecimalStrings('10.25', '5.75')).toBe('16');
        });

        test('avoids floating point errors', () => {
            expect(addDecimalStrings('0.1', '0.2')).toBe('0.3');
        });

        test('handles large balances', () => {
            expect(
                addDecimalStrings(
                    '999999999999999999999',
                    '1',
                ),
            ).toBe('1000000000000000000000');
        });
    });
});
