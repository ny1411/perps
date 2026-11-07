import { liqudationChecks } from './liquidationCheck.service';

// later implementation

export async function onPriceUpdateFromBinance(asset: string, price: number) {
	liqudationChecks(asset, price);
}
