import Decimal from 'decimal.js';

export const Money = Decimal.clone({ precision: 40 });
