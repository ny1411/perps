import type { ToEngine } from 'commons';
import { getInsuranceFundSnapshot } from '../../domain/risk/insuranceFund';
import { publisher } from '../../infrastructure/redis/client';

type GetInsuranceFundMessage = Extract<
	ToEngine,
	{ messageType: 'get_insurance_fund' }
> & {
	loopbackId: string;
};

export async function handleGetInsuranceFund(
	message: GetInsuranceFundMessage,
) {

	await publisher.xAdd('to-backend', '*', {
		loopbackId: message.loopbackId,
		status: 'accepted',
		insuranceFund: JSON.stringify(getInsuranceFundSnapshot()),
	});
}
