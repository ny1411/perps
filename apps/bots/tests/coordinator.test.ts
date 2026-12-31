import { describe, expect, test } from 'bun:test';
import { BotCoordinator } from '../src/botCoordinator';
import { loadBotConfig } from '../src/config';
import { BotHttpClient, BotHttpError, type FetchLike } from '../src/httpClient';
import type { BotWsClient } from '../src/wsClient';

function encodeTestJwt(userId: string): string {
	const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
	const payload = Buffer.from(
		JSON.stringify({ userId, exp: Math.floor(Date.now() / 1000) + 3600 }),
	).toString('base64url');
	return `${header}.${payload}.test-sig`;
}

function decodeTestJwt(token: string): { userId: string } {
	const parts = token.split('.');
	return JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as {
		userId: string;
	};
}

function createMockBackend() {
	const users = new Map<
		string,
		{ id: string; username: string; password: string; balance: number }
	>();
	const openOrders: Array<{
		orderId: string;
		userId: string;
		marketId: string;
		symbol: string;
		side: 'buy' | 'sell';
		price: string;
		qty: string;
		filledQty: string;
		remainingQty: string;
		leverage: string;
		status: 'Open' | 'PartiallyFilled';
	}> = [];
	const trades: Array<{
		takerId: string;
		makerId: string;
		side: 'buy' | 'sell';
		qty: string;
		price: string;
	}> = [];
	let seq = 0;

	const fetchFn: FetchLike = async (input, init) => {
		const url = new URL(String(input));
		const method = init?.method ?? 'GET';
		const headers = new Headers(init?.headers);
		const token = headers.get('token');
		let authedUserId: string | null = null;
		if (token) {
			const decoded = decodeTestJwt(token);
			authedUserId = decoded.userId;
		}
		const body =
			typeof init?.body === 'string' && init.body
				? (JSON.parse(init.body) as Record<string, any>)
				: {};

		const json = (payload: unknown, status = 200) =>
			new Response(JSON.stringify(payload), {
				status,
				headers: { 'Content-Type': 'application/json' },
			});

		if (method === 'POST' && url.pathname === '/auth/signup') {
			const id = `user-${users.size + 1}`;
			users.set(id, {
				id,
				username: body.username,
				password: body.password,
				balance: 0,
			});
			return json({ status: 'success', id }, 201);
		}

		if (method === 'POST' && url.pathname === '/auth/signin') {
			const found = [...users.values()].find(
				(u) => u.username === body.username && u.password === body.password,
			);
			if (!found) {
				return json({ status: 'error', message: 'User not found' }, 404);
			}
			const signed = encodeTestJwt(found.id);
			return json({ status: 'success', token: signed }, 201);
		}

		if (method === 'GET' && url.pathname === '/markets') {
			return json({
				status: 'success',
				markets: [
					{
						id: 'mkt-sol',
						slug: 'SOL-USDC',
						symbol: 'SOL_USDC',
						imageUrl: 'https://example.com/sol.png',
					},
				],
			});
		}

		if (!authedUserId || !users.has(authedUserId)) {
			return json({ status: 'error', message: 'Unauthorized' }, 401);
		}
		const user = users.get(authedUserId)!;

		if (method === 'GET' && url.pathname === '/account') {
			return json({
				status: 'success',
				user: { id: user.id, username: user.username },
				account: {
					userId: user.id,
					availableBalance: String(user.balance),
					lockedBalance: '0',
					positions: [],
				},
			});
		}

		if (method === 'POST' && url.pathname === '/onramp') {
			user.balance += Number(body.amount);
			return json({ status: 'success', message: 'Balance deposited successfully' });
		}

		if (method === 'GET' && url.pathname.startsWith('/orders/open')) {
			const parts = url.pathname.split('/');
			const scopedMarketId = parts.length === 4 ? parts[3] : undefined;
			const matching = openOrders.filter(
				(o) =>
					o.userId === user.id &&
					(!scopedMarketId || o.marketId === scopedMarketId),
			);
			return json({ status: 'success', openOrders: matching });
		}

		if (method === 'POST' && url.pathname === '/orders') {
			seq += 1;
			const orderId = `order-${seq}`;
			if (body.orderType === 'limit' && body.time_in_force === 'gtc') {
				openOrders.push({
					orderId,
					userId: user.id,
					marketId: body.marketId,
					symbol: 'SOL_USDC',
					side: body.side,
					price: body.price,
					qty: body.qty,
					filledQty: '0',
					remainingQty: body.qty,
					leverage: body.leverage,
					status: 'Open',
				});
				return json({
					status: 'success',
					orderId,
					orderStatus: 'Open',
					filledQty: '0',
					remainingQty: body.qty,
					initialMargin: '50',
				});
			}

			// Simulate IOC/market taker match sweeping across opposite resting orders
			const oppositeSide = body.side === 'buy' ? 'sell' : 'buy';
			const candidates = openOrders
				.filter(
					(o) =>
						o.marketId === body.marketId &&
						o.side === oppositeSide &&
						o.userId !== user.id,
				)
				.sort((a, b) =>
					body.side === 'buy'
						? Number(a.price) - Number(b.price)
						: Number(b.price) - Number(a.price),
				);

			let remainingToFill = Number(body.qty);
			let totalFilled = 0;

			for (const maker of candidates) {
				if (remainingToFill <= 0) break;
				if (
					body.orderType === 'limit' &&
					((body.side === 'buy' && Number(maker.price) > Number(body.price)) ||
						(body.side === 'sell' && Number(maker.price) < Number(body.price)))
				) {
					break;
				}
				const fillQty = Math.min(remainingToFill, Number(maker.remainingQty));
				if (fillQty <= 0) continue;

				maker.filledQty = String(Number(maker.filledQty) + fillQty);
				maker.remainingQty = String(Number(maker.remainingQty) - fillQty);
				if (Number(maker.remainingQty) <= 0) {
					const idx = openOrders.findIndex((o) => o.orderId === maker.orderId);
					if (idx !== -1) openOrders.splice(idx, 1);
				} else {
					maker.status = 'PartiallyFilled';
				}
				trades.push({
					takerId: user.id,
					makerId: maker.userId,
					side: body.side,
					qty: String(fillQty),
					price: maker.price,
				});
				totalFilled += fillQty;
				remainingToFill -= fillQty;
			}

			if (totalFilled <= 0) {
				return json({
					status: 'success',
					orderId,
					orderStatus: 'Closed',
					filledQty: '0',
					remainingQty: body.qty,
					initialMargin: '0',
				});
			}

			return json({
				status: 'success',
				orderId,
				orderStatus: remainingToFill <= 0 ? 'Filled' : 'PartiallyFilled',
				filledQty: String(totalFilled),
				remainingQty: String(Math.max(0, remainingToFill)),
				initialMargin: '10',
			});
		}

		if (method === 'DELETE' && url.pathname === '/orders') {
			const idx = openOrders.findIndex(
				(o) =>
					o.orderId === body.orderId &&
					o.marketId === body.marketId &&
					o.userId === user.id,
			);
			if (idx === -1) {
				return json({ status: 'error', message: 'Order not found' }, 422);
			}
			openOrders.splice(idx, 1);
			return json({ status: 'success', message: 'Order deleted successfully' });
		}

		return json({ status: 'error', message: 'Not found' }, 404);
	};

	return { fetchFn, users, openOrders, trades };
}

function createNoopWsClient(): BotWsClient {
	return {
		start() {},
		stop() {},
		setWatchedSymbols() {},
		refreshAuth() {},
	} as unknown as BotWsClient;
}

describe('BotHttpClient and BotCoordinator integration', () => {
	test('BotHttpClient signs up missing bot account, respects rate-limit Retry-After, and handles 422 cancel gracefully', async () => {
		const backend = createMockBackend();
		let return429Once = true;
		const wrappedFetch: FetchLike = async (input, init) => {
			if (String(input).endsWith('/markets') && return429Once) {
				return429Once = false;
				return new Response(JSON.stringify({ message: 'Too many requests' }), {
					status: 429,
					headers: { 'Retry-After': '2' },
				});
			}
			return backend.fetchFn(input, init);
		};

		const client = new BotHttpClient({
			baseUrl: 'http://localhost:3000',
			credentials: {
				username: 'bot-test',
				email: 'bot-test@perps.local',
				password: 'password123',
			},
			maxRequestsPerMinute: 200,
			fetchFn: wrappedFetch,
		});

		await client.ensureAuthenticated();
		expect(client.getToken()).not.toBeNull();

		await expect(client.getMarkets()).rejects.toBeInstanceOf(BotHttpError);
		expect(client.isRateLimited()).toBe(true);
		await expect(client.cancelOrder('mkt-sol', 'order-missing')).rejects.toBeInstanceOf(
			BotHttpError,
		);

		const uncooledClient = new BotHttpClient({
			baseUrl: 'http://localhost:3000',
			credentials: {
				username: 'bot-test',
				email: 'bot-test@perps.local',
				password: 'password123',
			},
			maxRequestsPerMinute: 200,
			fetchFn: backend.fetchFn,
		});
		const cancelMissing = await uncooledClient.cancelOrder(
			'mkt-sol',
			'order-missing',
		);
		expect(cancelMissing).toEqual({ cancelled: false, notFound: true });
	});

	test('BotCoordinator maintains 2 separate funded accounts, 7 bids, 7 asks, executes matches, and refills < 50,000', async () => {
		const backend = createMockBackend();
		const config = loadBotConfig({
			BOT_TAKER_MIN_MS: '1',
			BOT_TAKER_MAX_MS: '1',
			BOT_TICK_INTERVAL_MS: '5000',
			BOT_REPRICE_THRESHOLD_BPS: '15',
		});

		const buyHttp = new BotHttpClient({
			baseUrl: config.backendUrl,
			credentials: config.buyBot,
			maxRequestsPerMinute: config.maxRequestsPerMinute,
			fetchFn: backend.fetchFn,
		});
		const sellHttp = new BotHttpClient({
			baseUrl: config.backendUrl,
			credentials: config.sellBot,
			maxRequestsPerMinute: config.maxRequestsPerMinute,
			fetchFn: backend.fetchFn,
		});

		const coordinator = new BotCoordinator({
			config,
			buyHttp,
			sellHttp,
			marketWs: createNoopWsClient(),
			buyWs: createNoopWsClient(),
			sellWs: createNoopWsClient(),
			rng: () => 0.42,
		});

		await coordinator.start();
		try {
			expect(backend.users.size).toBe(2);
			for (const u of backend.users.values()) {
				expect(u.balance).toBe(100_000);
			}

			// Unhealthy oracle must keep book untouched
			coordinator.onOrderbookSnapshot({
				marketId: 'mkt-sol',
				symbol: 'SOL_USDC',
				bids: [],
				asks: [],
				markPrice: 100,
				indexPrice: 100,
				isOracleHealthy: false,
				lastTradedPrice: null,
				receivedAtMs: Date.now(),
			});
			await coordinator.runTick(Date.now() + 100);
			expect(backend.openOrders).toHaveLength(0);

			// Healthy oracle -> seeds 7 bids + 7 asks and executes 1 taker match while restoring 7+7
			coordinator.onOrderbookSnapshot({
				marketId: 'mkt-sol',
				symbol: 'SOL_USDC',
				bids: [],
				asks: [],
				markPrice: 100,
				indexPrice: 100,
				isOracleHealthy: true,
				lastTradedPrice: null,
				receivedAtMs: Date.now(),
			});
			await coordinator.runTick(Date.now() + 200);

			const openBids = backend.openOrders.filter((o) => o.side === 'buy');
			const openAsks = backend.openOrders.filter((o) => o.side === 'sell');
			expect(openBids).toHaveLength(7);
			expect(openAsks).toHaveLength(7);
			expect(backend.trades.length).toBeGreaterThanOrEqual(1);
			expect(backend.trades[0]!.takerId).not.toBe(backend.trades[0]!.makerId);

			for (const bid of openBids) {
				expect(Number(bid.price)).toBeLessThan(100);
			}
			for (const ask of openAsks) {
				expect(Number(ask.price)).toBeGreaterThan(100);
			}

			// Move markPrice sharply to 103 -> cancels crossed asks/drifted orders and re-quotes around 103
			coordinator.onOrderbookSnapshot({
				marketId: 'mkt-sol',
				symbol: 'SOL_USDC',
				bids: openBids.map((o) => ({ price: Number(o.price), size: Number(o.remainingQty) })),
				asks: openAsks.map((o) => ({ price: Number(o.price), size: Number(o.remainingQty) })),
				markPrice: 103,
				indexPrice: 103,
				isOracleHealthy: true,
				lastTradedPrice: 100.1,
				receivedAtMs: Date.now(),
			});
			await coordinator.runTick(Date.now() + 500);

			const updatedBids = backend.openOrders.filter((o) => o.side === 'buy');
			const updatedAsks = backend.openOrders.filter((o) => o.side === 'sell');
			expect(updatedBids).toHaveLength(7);
			expect(updatedAsks).toHaveLength(7);
			for (const ask of updatedAsks) {
				expect(Number(ask.price)).toBeGreaterThan(103);
			}

			// Simulate user_snapshot balance drop below 50,000 -> refills via /onramp to 100,000
			const buyerUser = [...backend.users.values()].find(
				(u) => u.username === config.buyBot.username,
			)!;
			buyerUser.balance = 42_000;
			await coordinator.onUserSnapshot(
				'buy',
				{
					userId: buyerUser.id,
					availableBalance: '42000',
					lockedBalance: '0',
					positions: [],
				},
				Date.now() + 3_000,
			);
			expect(buyerUser.balance).toBe(100_000);
		} finally {
			coordinator.stop();
		}
	});
});
