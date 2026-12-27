import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	mock,
	test,
} from 'bun:test';
import express from 'express';
import { Prisma as RealPrisma } from '../../../packages/db/generated/prisma/client';

if (!process.env.PUBLIC_JWT_SECRET?.trim()) {
	process.env.PUBLIC_JWT_SECRET = 'unit-public-jwt-secret';
}
process.env.SKIP_ENGINE_REPLY_LOOP = '1';

const mockUserUpdate = mock(async (_args: any) => ({
	id: 'user-1',
	balance: '0',
}));
const mockSendToEngineQueue = mock(async (_msg: any) => ({
	loopbackId: 'lb-1',
	status: 'accepted' as const,
}));

mock.module('db', () => ({
	prisma: {
		user: {
			update: mockUserUpdate,
		},
	},
	Prisma: RealPrisma,
}));

mock.module('../src/infrastructure/redis/engineQueue/redisClient', () => ({
	BACKEND_CONSUMER_GROUP_ID: 'backend-test',
	client: {},
	subscriber: Promise.resolve({}),
}));

mock.module('../src/infrastructure/redis/engineQueue/sendToEngineQueue', () => ({
	sendToEngineQueue: mockSendToEngineQueue,
}));

const { parseEngineWireReply, syncSettledBalancesToDb } = await import(
	'../src/infrastructure/redis/engineQueue/readFromEngineQueue'
);
const { calculateHyperliquidLiquidationPrice } = await import(
	'../src/services/liquidationCheck.service'
);
const { riskRouter } = await import('../src/routes/risk');
const jwt = (await import('jsonwebtoken')).default;

describe('Backend risk routes, Hyperliquid helper, and liquidation/ADL DB balance sync', () => {
	let server: ReturnType<express.Express['listen']>;
	let baseUrl = '';

	beforeAll(async () => {
		const app = express();
		app.use(express.json());
		app.use('/risk', riskRouter);
		server = app.listen(0);
		await new Promise<void>((resolve) => server.once('listening', resolve));
		const addr = server.address();
		if (!addr || typeof addr === 'string') throw new Error('No port');
		baseUrl = `http://127.0.0.1:${addr.port}`;
	});

	afterAll(async () => {
		await new Promise<void>((resolve, reject) =>
			server.close((err) => (err ? reject(err) : resolve())),
		);
	});

	beforeEach(() => {
		if (!process.env.PUBLIC_JWT_SECRET?.trim()) {
			process.env.PUBLIC_JWT_SECRET = 'unit-public-jwt-secret';
		}
		mockUserUpdate.mockReset();
		mockUserUpdate.mockResolvedValue({ id: 'user-1', balance: '0' });
		mockSendToEngineQueue.mockReset();
	});

	test('calculates Hyperliquid liquidation price with dynamic 50x -> l=0.01', () => {
		const res = calculateHyperliquidLiquidationPrice({
			side: 'long',
			qty: '2',
			entryPrice: '100',
			isolatedMargin: '10',
			markPrice: '100',
		});
		expect(res.maintenanceMargin).toBe('2');
		expect(res.marginAvailable).toBe('8');
		expect(res.bankruptcyPrice).toBe('95');
		expect(res.isLiquidatable).toBe(false);
	});

	test('syncSettledBalancesToDb syncs all liquidated & ADLed user balances to Postgres and survives missing rows', async () => {
		mockUserUpdate
			.mockResolvedValueOnce({ id: 'liq-user', balance: '500' })
			.mockRejectedValueOnce(new Error('Record to update not found'))
			.mockResolvedValueOnce({ id: 'adl-user', balance: '1240.5' });

		const parsed = parseEngineWireReply({
			loopbackId: '',
			status: 'accepted',
			balanceUpdates: JSON.stringify({
				'liq-user': '500',
				'non-db-user': '0',
				'adl-user': '1240.5',
			}),
		});

		await syncSettledBalancesToDb(parsed, '10-0');

		expect(mockUserUpdate).toHaveBeenCalledTimes(3);
		expect(mockUserUpdate).toHaveBeenNthCalledWith(1, {
			where: { id: 'liq-user' },
			data: { balance: '500' },
		});
		expect(mockUserUpdate).toHaveBeenNthCalledWith(3, {
			where: { id: 'adl-user' },
			data: { balance: '1240.5' },
		});
	});

	test('GET /risk/insurance-fund returns engine insurance fund snapshot', async () => {
		const mockSnapshot = {
			balance: '150.25',
			highWaterMark: '150.25',
			adlThresholdRatio: '0.5',
			totalTradingFeeInflows: '100',
			totalLiquidationFees: '30.25',
			totalBankruptcySurpluses: '20',
			totalBadDebtPaid: '0',
			totalAdlOffset: '0',
			adlTriggerCount: 0,
			liquidationCount: 2,
			vaultPositionCount: 1,
		};
		mockSendToEngineQueue.mockResolvedValueOnce({
			loopbackId: 'lb-if',
			status: 'accepted',
			insuranceFund: mockSnapshot,
		} as any);

		const res = await fetch(`${baseUrl}/risk/insurance-fund`);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			status: string;
			insuranceFund: typeof mockSnapshot;
		};
		expect(body.status).toBe('success');
		expect(body.insuranceFund).toEqual(mockSnapshot);
	});

	test('GET /risk/liquidations scopes history to authenticated user', async () => {
		const token = jwt.sign(
			{ userId: 'trader-99' },
			process.env.PUBLIC_JWT_SECRET!,
		);
		mockSendToEngineQueue.mockResolvedValueOnce({
			loopbackId: 'lb-liq',
			status: 'accepted',
			liquidations: [],
		} as any);

		const res = await fetch(
			`${baseUrl}/risk/liquidations?marketId=mkt-1&limit=25`,
			{
				headers: { token },
			},
		);
		expect(res.status).toBe(200);
		expect(mockSendToEngineQueue).toHaveBeenCalledWith({
			messageType: 'get_liquidations',
			userId: 'trader-99',
			marketId: 'mkt-1',
			limit: 25,
		});
	});
});
