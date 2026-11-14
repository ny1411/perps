
import { mock } from 'bun:test';

export const prisma = {
    user: {
        create: mock(async (_args: any) => ({
            id: 'user-1',
            username: 'testuser',
            email: 'test@example.com',
            password: 'Password123',
            balance: '0',
        })),

        findFirst: mock(async (_args: any) => ({
            id: 'user-1',
            username: 'testuser',
            email: 'test@example.com',
            password: 'Password123',
            balance: '0',
        })),

        update: mock(async (_args: any) => ({
            id: 'user-1',
            balance: '100',
        })),
    },

    market: {
        create: mock(async (_args: any) => ({
            id: 'market-1',
            slug: 'btc-usdt',
            imageUrl: 'https://example.com/btc.png',
        })),

        findUnique: mock(async (_args: any) => ({
            id: 'market-1',
            slug: 'btc-usdt',
        })),
    },
};

export class MockPrismaError extends Error {
    code: string;

    constructor(code: string) {
        super('Mock Prisma error');
        this.code = code;
    }
}

export const mockLoopback = mock(async (_message: any) => ({
    loopbackId: 'loopback-1',
    status: 'accepted' as const,
    orderId: 'order-1',
    initialMargin: '10',
    result: {
        orderId: 'order-1',
        status: 'Open' as const,
        filledQty: '0',
        remainingQty: '1',
        fills: [],
    },
}));

// Mock Prisma.
mock.module('db', () => ({
    prisma,
    Prisma: {
        PrismaClientKnownRequestError: MockPrismaError,
    },
}));

// Mock engine communication.
mock.module('../loopback', () => ({
    loopback: mockLoopback,
}));
