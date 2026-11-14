
import { test, expect } from 'bun:test';

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://localhost:3000';
const ADMIN_SECRET = process.env.ADMIN_SECRET!;

const unique = crypto.randomUUID();

const user = {
    username: `test_${unique}`,
    email: `test_${unique}@example.com`,
    password: 'TestPassword123',
};

let token = '';
let userId = '';
let marketId = '';
let orderId = '';

async function request(
    path: string,
    method = 'GET',
    body?: unknown,
    headers: Record<string, string> = {},
) {
    const response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });

    const data = await response.json();

    console.log(`\n${method} ${path}`);
    console.log('Status:', response.status);
    console.log('Response:', data);

    return {
        status: response.status,
        data,
    };
}

function authHeaders() {
    return {
        Authorization: `Bearer ${token}`,
    };
}

test('Backend integration tests - sequential execution', async () => {
    // =========================================
    // 1. SIGNUP
    // =========================================

    console.log('\n========== SIGNUP ==========');

    const signup = await request('/signup', 'POST', user);

    expect(signup.status).toBe(201);
    expect(signup.data.status).toBe('success');
    expect(signup.data.id).toBeDefined();

    userId = signup.data.id;

    // =========================================
    // 2. SIGNIN
    // =========================================

    console.log('\n========== SIGNIN ==========');

    const signin = await request('/signin', 'POST', {
        username: user.username,
        password: user.password,
    });

    expect(signin.status).toBe(201);
    expect(signin.data.status).toBe('success');
    expect(signin.data.token).toBeDefined();

    token = signin.data.token;

    // =========================================
    // 3. INVALID SIGNIN
    // =========================================

    console.log('\n========== INVALID SIGNIN ==========');

    const invalidSignin = await request('/signin', 'POST', {
        username: user.username,
        password: 'WrongPassword123',
    });

    expect(invalidSignin.status).toBe(404);

    // =========================================
    // 4. AUTHENTICATION CHECK
    // =========================================

    console.log('\n========== AUTHENTICATION CHECK ==========');

    const invalidAuth = await request(
        '/onramp',
        'POST',
        { amount: '100' },
        {
            Authorization: 'Bearer invalid-token',
        },
    );

    expect(invalidAuth.status).toBe(401);

    // =========================================
    // 5. INVALID ONRAMP
    // =========================================

    console.log('\n========== INVALID ONRAMP ==========');

    const invalidOnramp = await request(
        '/onramp',
        'POST',
        { amount: '-100' },
        authHeaders(),
    );

    expect(invalidOnramp.status).toBe(400);

    // =========================================
    // 6. VALID ONRAMP
    // =========================================

    console.log('\n========== VALID ONRAMP ==========');

    const onramp = await request(
        '/onramp',
        'POST',
        { amount: '10000' },
        authHeaders(),
    );

    expect(onramp.status).toBe(200);
    expect(onramp.data.status).toBe('success');

    // =========================================
    // 7. INVALID MARKET CREATION
    // =========================================

    console.log('\n========== INVALID MARKET ==========');

    const invalidMarket = await request(
        '/admin/market',
        'POST',
        {
            slug: '',
            imageUrl: 'invalid-url',
        },
        {
            token: ADMIN_SECRET,
        },
    );

    expect(invalidMarket.status).toBe(400);

    // =========================================
    // 8. UNAUTHORIZED MARKET CREATION
    // =========================================

    console.log('\n========== UNAUTHORIZED MARKET ==========');

    const unauthorizedMarket = await request(
        '/admin/market',
        'POST',
        {
            slug: `test-market-${unique}`,
            imageUrl: 'https://example.com/market.png',
        },
        {
            token: 'wrong-secret',
        },
    );

    expect(unauthorizedMarket.status).toBe(401);

    // =========================================
    // 9. CREATE MARKET
    // =========================================

    console.log('\n========== CREATE MARKET ==========');

    const createMarket = await request(
        '/admin/market',
        'POST',
        {
            slug: `test-market-${unique}`,
            imageUrl: 'https://example.com/market.png',
        },
        {
            token: ADMIN_SECRET,
        },
    );

    expect(createMarket.status).toBe(201);
    expect(createMarket.data.status).toBe('success');
    expect(createMarket.data.marketId).toBeDefined();

    marketId = createMarket.data.marketId;

    // =========================================
    // 10. DUPLICATE MARKET
    // =========================================

    console.log('\n========== DUPLICATE MARKET ==========');

    const duplicateMarket = await request(
        '/admin/market',
        'POST',
        {
            slug: `test-market-${unique}`,
            imageUrl: 'https://example.com/market.png',
        },
        {
            token: ADMIN_SECRET,
        },
    );

    expect(duplicateMarket.status).toBe(409);

    // =========================================
    // 11. RETRY MARKET INITIALIZATION
    // =========================================

    console.log('\n========== RETRY MARKET ==========');

    const retryMarket = await request(
        `/admin/market/${marketId}/retry`,
        'POST',
        undefined,
        {
            token: ADMIN_SECRET,
        },
    );

    expect(retryMarket.status).toBe(200);
    expect(retryMarket.data.status).toBe('success');

    // =========================================
    // 12. INVALID ORDER
    // =========================================

    console.log('\n========== INVALID ORDER ==========');

    const invalidOrder = await request(
        '/order',
        'POST',
        {
            marketId,
            orderType: 'limit',
            side: 'buy',
            price: '-100',
            qty: '1',
            leverage: '10',
        },
        authHeaders(),
    );

    expect(invalidOrder.status).toBe(400);

    // =========================================
    // 13. VALID LIMIT ORDER
    // =========================================

    console.log('\n========== VALID LIMIT ORDER ==========');

    const createOrder = await request(
        '/order',
        'POST',
        {
            marketId,
            orderType: 'limit',
            side: 'buy',
            price: '100',
            qty: '1',
            leverage: '10',
        },
        authHeaders(),
    );

    expect(createOrder.status).toBe(200);
    expect(createOrder.data.status).toBe('success');
    expect(createOrder.data.orderId).toBeDefined();
    expect(createOrder.data.initialMargin).toBeDefined();

    orderId = createOrder.data.orderId;

    expect(createOrder.data.initialMargin).toBe('10');

    // =========================================
    // 14. INVALID LEVERAGE
    // =========================================

    console.log('\n========== INVALID LEVERAGE ==========');

    const invalidLeverage = await request(
        '/order',
        'POST',
        {
            marketId,
            orderType: 'limit',
            side: 'buy',
            price: '100',
            qty: '1',
            leverage: '0.5',
        },
        authHeaders(),
    );

    expect(invalidLeverage.status).toBe(400);

    // =========================================
    // TEST SUMMARY
    // =========================================

    console.log('\n========== TEST SUMMARY ==========');
    console.log({
        userId,
        marketId,
        orderId,
        username: user.username,
    });

    expect(userId).toBeDefined();
    expect(marketId).toBeDefined();
    expect(orderId).toBeDefined();
});
