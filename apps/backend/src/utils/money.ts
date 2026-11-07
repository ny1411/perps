import Decimal from 'decimal.js';

const Money = Decimal.clone({ precision: 40 });

/** Parses positive decimal strings without converting through JavaScript numbers. */
export function isPositiveDecimalString(value: unknown): value is string {
	return typeof value === 'string' && /^\d+(\.\d+)?$/.test(value);
}

export function addDecimalStrings(left: string, right: string): string {
	return new Money(left).plus(right).toFixed();
}

export function isGreaterThanZero(value: string): boolean {
	return new Money(value).gt(0);
}

export function isAtLeastOne(value: string): boolean {
	return new Money(value).gte(1);
}
