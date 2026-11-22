import Money from 'decimal.js';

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

export function isZero(value: string): boolean {
	return new Money(value).isZero();
}

export function isLessThan(value1: string, value2: string): boolean {
	return new Money(value1).lt(value2);
}

export function differenceOf(value1: string, value2: string) {
	return new Money(value1).minus(value2);
}
