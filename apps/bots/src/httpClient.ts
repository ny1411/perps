import type { AccountSnapshot, EngineOpenOrder } from 'commons';
import type { BotCredentials } from './config';

export interface MarketCatalogItem {
	id: string;
	slug: string;
	symbol: string;
	imageUrl: string;
}

export interface PlaceOrderParams {
	marketId: string;
	orderType: 'limit' | 'market';
	time_in_force: 'gtc' | 'ioc' | 'fok';
	side: 'buy' | 'sell';
	qty: string;
	leverage: string;
	price?: string;
}

export interface PlaceOrderResult {
	orderId: string;
	orderStatus: 'Open' | 'PartiallyFilled' | 'Filled' | 'Closed';
	filledQty: string;
	remainingQty: string;
	initialMargin: string;
}

export class BotHttpError extends Error {
	public readonly status: number;
	public readonly retryAfterMs?: number;

	constructor(message: string, status: number, retryAfterMs?: number) {
		super(message);
		this.name = 'BotHttpError';
		this.status = status;
		this.retryAfterMs = retryAfterMs;
	}
}

export type FetchLike = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

function decodeJwtExpiryMs(token: string): number | null {
	try {
		const parts = token.split('.');
		if (parts.length !== 3 || !parts[1]) return null;
		const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
		const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
		const payload = JSON.parse(
			Buffer.from(padded, 'base64').toString('utf8'),
		) as { exp?: unknown };
		return typeof payload.exp === 'number' && Number.isFinite(payload.exp)
			? payload.exp * 1000
			: null;
	} catch {
		return null;
	}
}

/**
 * Standard user HTTP client that interacts exclusively with public/user backend routes.
 */
export class BotHttpClient {
	private readonly baseUrl: string;
	private readonly credentials: BotCredentials;
	private readonly maxRequestsPerMinute: number;
	private readonly fetchFn: FetchLike;

	private token: string | null = null;
	private tokenExpiresAtMs: number | null = null;
	private userId: string | null = null;
	private requestTimestamps: number[] = [];
	private rateLimitedUntilMs = 0;

	constructor(options: {
		baseUrl: string;
		credentials: BotCredentials;
		maxRequestsPerMinute: number;
		fetchFn?: FetchLike;
	}) {
		this.baseUrl = options.baseUrl.replace(/\/+$/, '');
		this.credentials = options.credentials;
		this.maxRequestsPerMinute = options.maxRequestsPerMinute;
		this.fetchFn = options.fetchFn ?? fetch;
	}

	public getToken(): string | null {
		return this.token;
	}

	public getUserId(): string | null {
		return this.userId;
	}

	public getUsername(): string {
		return this.credentials.username;
	}

	/**
	 * Reports remaining request headroom in the current 60-second sliding window.
	 */
	public getRemainingBudget(nowMs = Date.now()): number {
		if (nowMs < this.rateLimitedUntilMs) return 0;
		this.pruneWindow(nowMs);
		return Math.max(0, this.maxRequestsPerMinute - this.requestTimestamps.length);
	}

	public isRateLimited(nowMs = Date.now()): boolean {
		return this.getRemainingBudget(nowMs) <= 0;
	}

	private pruneWindow(nowMs: number): void {
		const cutoff = nowMs - 60_000;
		while (
			this.requestTimestamps.length > 0 &&
			this.requestTimestamps[0]! <= cutoff
		) {
			this.requestTimestamps.shift();
		}
	}

	private reserveBudget(nowMs = Date.now()): void {
		if (nowMs < this.rateLimitedUntilMs) {
			const waitMs = this.rateLimitedUntilMs - nowMs;
			throw new BotHttpError(
				`Rate limit cooldown active for ${waitMs}ms`,
				429,
				waitMs,
			);
		}
		this.pruneWindow(nowMs);
		if (this.requestTimestamps.length >= this.maxRequestsPerMinute) {
			throw new BotHttpError('Local per-bot request budget exhausted', 429, 1_000);
		}
		this.requestTimestamps.push(nowMs);
	}

	private async rawJsonRequest<T>(
		path: string,
		init: RequestInit & { auth?: boolean; reserve?: boolean } = {},
	): Promise<{ status: number; data: T }> {
		const { auth = true, reserve = true, ...fetchInit } = init;
		if (auth) {
			await this.ensureAuthenticated();
		}
		if (reserve) {
			this.reserveBudget();
		}

		const headers = new Headers(fetchInit.headers);
		if (fetchInit.body !== undefined && !headers.has('Content-Type')) {
			headers.set('Content-Type', 'application/json');
		}
		if (auth && this.token) {
			headers.set('token', this.token);
		}

		const response = await this.fetchFn(`${this.baseUrl}${path}`, {
			...fetchInit,
			headers,
		});

		const text = await response.text();
		let parsed: unknown = {};
		if (text) {
			try {
				parsed = JSON.parse(text);
			} catch {
				parsed = { message: text };
			}
		}

		if (response.status === 429) {
			const retryHeader = Number(response.headers.get('retry-after'));
			const retryAfterMs =
				Number.isFinite(retryHeader) && retryHeader > 0
					? retryHeader * 1_000
					: 5_000;
			this.rateLimitedUntilMs = Date.now() + retryAfterMs;
			throw new BotHttpError('Backend rate limit reached', 429, retryAfterMs);
		}

		if (response.status === 401 && auth) {
			this.token = null;
			this.tokenExpiresAtMs = null;
		}

		return { status: response.status, data: parsed as T };
	}

	/**
	 * Signs in an existing bot account or signs it up first on 404.
	 */
	public async ensureAuthenticated(forceRefresh = false): Promise<void> {
		const now = Date.now();
		if (
			!forceRefresh &&
			this.token &&
			(this.tokenExpiresAtMs === null || this.tokenExpiresAtMs - now > 5 * 60_000)
		) {
			return;
		}

		const trySignin = async () =>
			this.rawJsonRequest<{ status?: string; token?: string; message?: string }>(
				'/auth/signin',
				{
					method: 'POST',
					auth: false,
					reserve: false,
					body: JSON.stringify({
						username: this.credentials.username,
						password: this.credentials.password,
					}),
				},
			);

		let signinRes = await trySignin();
		if (signinRes.status === 404) {
			const signupRes = await this.rawJsonRequest<{
				status?: string;
				id?: string;
				message?: string;
			}>('/auth/signup', {
				method: 'POST',
				auth: false,
				reserve: false,
				body: JSON.stringify({
					username: this.credentials.username,
					email: this.credentials.email,
					password: this.credentials.password,
				}),
			});

			if (signupRes.status >= 400 && signupRes.status !== 409) {
				throw new BotHttpError(
					signupRes.data.message ?? 'Bot signup failed',
					signupRes.status,
				);
			}

			signinRes = await trySignin();
		}

		if (signinRes.status >= 400 || !signinRes.data.token) {
			throw new BotHttpError(
				signinRes.data.message ?? 'Bot signin failed',
				signinRes.status,
			);
		}

		this.token = signinRes.data.token;
		this.tokenExpiresAtMs = decodeJwtExpiryMs(signinRes.data.token);
	}

	public async getMarkets(): Promise<MarketCatalogItem[]> {
		const res = await this.rawJsonRequest<{
			status?: string;
			markets?: MarketCatalogItem[];
			message?: string;
		}>('/markets', { method: 'GET', auth: false });
		if (res.status >= 400 || !Array.isArray(res.data.markets)) {
			throw new BotHttpError(
				res.data.message ?? 'Failed to fetch markets',
				res.status,
			);
		}
		return res.data.markets;
	}

	public async getAccount(): Promise<AccountSnapshot> {
		const res = await this.rawJsonRequest<{
			status?: string;
			user?: { id: string };
			account?: AccountSnapshot;
			message?: string;
		}>('/account', { method: 'GET' });
		if (res.status >= 400 || !res.data.account) {
			throw new BotHttpError(
				res.data.message ?? 'Failed to fetch bot account',
				res.status,
			);
		}
		this.userId = res.data.account.userId;
		return res.data.account;
	}

	public async onramp(amount: string): Promise<void> {
		const res = await this.rawJsonRequest<{ status?: string; message?: string }>(
			'/onramp',
			{
				method: 'POST',
				body: JSON.stringify({ amount }),
			},
		);
		if (res.status >= 400) {
			throw new BotHttpError(
				res.data.message ?? 'Onramp failed',
				res.status,
			);
		}
	}

	public async getOpenOrders(marketId?: string): Promise<EngineOpenOrder[]> {
		const path = marketId
			? `/orders/open/${encodeURIComponent(marketId)}`
			: '/orders/open';
		const res = await this.rawJsonRequest<{
			status?: string;
			openOrders?: EngineOpenOrder[];
			message?: string;
		}>(path, { method: 'GET' });
		if (res.status >= 400 || !Array.isArray(res.data.openOrders)) {
			throw new BotHttpError(
				res.data.message ?? 'Failed to fetch open orders',
				res.status,
			);
		}
		return res.data.openOrders;
	}

	public async placeOrder(params: PlaceOrderParams): Promise<PlaceOrderResult> {
		const res = await this.rawJsonRequest<{
			status?: string;
			message?: string;
			orderId?: string;
			orderStatus?: PlaceOrderResult['orderStatus'];
			filledQty?: string;
			remainingQty?: string;
			initialMargin?: string;
		}>('/orders', {
			method: 'POST',
			body: JSON.stringify(params),
		});

		if (res.status >= 400 || !res.data.orderId || !res.data.orderStatus) {
			throw new BotHttpError(
				res.data.message ?? 'Order placement failed',
				res.status,
			);
		}

		return {
			orderId: res.data.orderId,
			orderStatus: res.data.orderStatus,
			filledQty: res.data.filledQty ?? '0',
			remainingQty: res.data.remainingQty ?? params.qty,
			initialMargin: res.data.initialMargin ?? '0',
		};
	}

	public async cancelOrder(
		marketId: string,
		orderId: string,
	): Promise<{ cancelled: boolean; notFound: boolean }> {
		const res = await this.rawJsonRequest<{ status?: string; message?: string }>(
			'/orders',
			{
				method: 'DELETE',
				body: JSON.stringify({ marketId, orderId }),
			},
		);

		if (res.status === 422 && res.data.message === 'Order not found') {
			return { cancelled: false, notFound: true };
		}

		if (res.status >= 400) {
			throw new BotHttpError(
				res.data.message ?? 'Order cancellation failed',
				res.status,
			);
		}

		return { cancelled: true, notFound: false };
	}
}
