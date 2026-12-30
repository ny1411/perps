import {
  formatTradeTime,
  parseTradeTimestampMs,
  type EnginePosition,
  type ExchangeId,
  type InsuranceFundSnapshot,
  type LiquidationRecord,
  type MarketCatalogItem,
  type MarketFeedConfig,
  type OrderTimeInForce,
  type Trade,
  type UserSnapshotEvent,
} from '../types/exchange';
import type { ChartCandleWithVolume, ChartTimeframe } from '../lib/chartUtils';
import type { UTCTimestamp } from 'lightweight-charts';

export const API_BASE = '/api';

export interface DecodedToken {
  userId?: string;
  exp?: number;
  iat?: number;
}

export function decodeJwt(token: string): DecodedToken | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

export function isTokenValid(token: string | null): boolean {
  if (!token) return false;
  const decoded = decodeJwt(token);
  if (!decoded) return false;
  if (decoded.exp && decoded.exp * 1000 <= Date.now()) {
    return false;
  }
  return true;
}

export function isAuthenticated(): boolean {
  try {
    const token = localStorage.getItem('perps_token');
    if (!isTokenValid(token)) {
      if (token) {
        localStorage.removeItem('perps_token');
        localStorage.removeItem('perps_username');
        localStorage.removeItem('perps_userId');
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// --------------------------------------------------------------------------
// 1. Custom ApiError Class & Types
// --------------------------------------------------------------------------

export type ApiErrorCode =
  | 'OPERATION_PENDING'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'INVALID_JSON_RESPONSE'
  | 'HTML_RESPONSE_INSTEAD_OF_JSON'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'UNKNOWN_ERROR';

export class ApiError extends Error {
  public readonly status: number;
  public readonly statusText: string;
  public readonly code: ApiErrorCode;
  public readonly url: string;
  public readonly method: string;
  public readonly details?: unknown;
  public readonly isHtmlResponse: boolean;
  public readonly rawText?: string;

  constructor(params: {
    message: string;
    status: number;
    statusText: string;
    code: ApiErrorCode;
    url: string;
    method: string;
    details?: unknown;
    isHtmlResponse?: boolean;
    rawText?: string;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status;
    this.statusText = params.statusText;
    this.code = params.code;
    this.url = params.url;
    this.method = params.method;
    this.details = params.details;
    this.isHtmlResponse = !!params.isHtmlResponse;
    this.rawText = params.rawText;

    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

// --------------------------------------------------------------------------
// 2. Result-Tuple Helper (Go-style [data, error])
// --------------------------------------------------------------------------

export async function safeApiCall<T>(
  promise: Promise<T>
): Promise<[T, null] | [null, ApiError]> {
  try {
    const data = await promise;
    return [data, null];
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      return [null, err];
    }
    const fallback = new ApiError({
      message: (err as Error)?.message || 'An unexpected error occurred',
      status: 0,
      statusText: 'Unknown Error',
      code: 'UNKNOWN_ERROR',
      url: '',
      method: '',
      details: err,
    });
    return [null, fallback];
  }
}

// --------------------------------------------------------------------------
// 3. Status Message Formatter
// --------------------------------------------------------------------------

function getFriendlyStatusMessage(
  status: number,
  method: string,
  url: string,
  serverMessage?: string
): string {
  if (
    serverMessage &&
    typeof serverMessage === 'string' &&
    serverMessage.trim() &&
    !serverMessage.startsWith('<!DOCTYPE') &&
    !serverMessage.startsWith('<html')
  ) {
    return serverMessage.trim();
  }

  switch (status) {
    case 400:
      return 'Bad request (400): The server rejected the request parameters. Please verify your inputs.';
    case 401:
      return 'Unauthorized (401): Your session has expired or credentials are invalid. Please sign in again.';
    case 403:
      return 'Forbidden (403): You do not have permission to access this resource or administrative route.';
    case 404:
      return `Route not found (404): The API endpoint '${method} ${url}' does not exist on the server.`;
    case 409:
      return 'Conflict (409): The request conflicts with current server state.';
    case 422:
      return 'Unprocessable Entity (422): Request rejected by trading engine validation.';
    case 429:
      return 'Rate limited (429): Too many requests. Please slow down and try again shortly.';
    case 500:
      return 'Internal server error (500): The backend encountered an unexpected condition.';
    case 502:
      return 'Bad Gateway (502): The backend service or engine is unreachable or restarting.';
    case 503:
      return 'Service Unavailable (503): The server is temporarily overloaded or down for maintenance.';
    case 504:
      return 'Gateway Timeout (504): The upstream matching engine timed out responding.';
    default:
      if (status >= 400 && status < 500) {
        return `Client error (${status}): Request could not be completed.`;
      }
      if (status >= 500) {
        return `Server error (${status}): Backend service error encountered.`;
      }
      return `Unexpected response (status ${status}).`;
  }
}

// --------------------------------------------------------------------------
// 4. Centralized Request Client with Timeout, Safe JSON & Exponential Backoff
// --------------------------------------------------------------------------

export interface RequestOptions extends RequestInit {
  timeoutMs?: number;
  onPending?: () => void;
  retry?: boolean | number;
  retryDelayMs?: number;
  token?: string | null;
  adminKey?: string;
  skipAuthExpiredEvent?: boolean;
}

export async function request<T = any>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const fullUrl = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint}`;

  if (endpoint.startsWith('/admin') && !options.adminKey?.trim()) {
    throw new ApiError({
      message: 'x-admin-key is required for admin routes.',
      status: 403,
      statusText: 'Forbidden',
      code: 'FORBIDDEN',
      url: endpoint,
      method,
    });
  }
  const timeoutMs = options.timeoutMs ?? 12000;
  const maxRetries =
    method !== 'GET' || options.retry === false ? 0 :
    typeof options.retry === 'number'
      ? options.retry
      : options.retry
      ? 2
      : method === 'GET'
      ? 1
      : 0;
  const initialRetryDelay = options.retryDelayMs ?? 400;

  let attempt = 0;

  while (true) {
    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    if (options.signal) {
      options.signal.addEventListener('abort', () => controller.abort());
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.headers as Record<string, string>),
    };

    if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    if (options.adminKey) {
      headers['x-admin-key'] = options.adminKey;
    }

    if (options.token) {
      headers['token'] = options.token;
    }

    try {
      const response = await fetch(fullUrl, {
        ...options,
        method,
        headers,
        signal: controller.signal,
      });

      clearTimeout(timeoutTimer);

      const contentType = response.headers.get('content-type') || '';
      let rawText = '';
      try {
        rawText = await response.text();
      } catch (err: any) {
        throw new ApiError({
          message: `Failed to read response body: ${err?.message || 'Stream error'}`,
          status: response.status,
          statusText: response.statusText,
          code: 'NETWORK_ERROR',
          url: endpoint,
          method,
        });
      }

      const trimmedText = rawText.trim();
      const isHtml =
        contentType.includes('text/html') ||
        trimmedText.startsWith('<!DOCTYPE') ||
        trimmedText.startsWith('<!doctype') ||
        trimmedText.startsWith('<html') ||
        trimmedText.startsWith('<HTML');

      let parsedJson: any = null;
      let jsonParseError = false;
      if (!isHtml && trimmedText) {
        try {
          parsedJson = JSON.parse(trimmedText);
        } catch {
          jsonParseError = true;
        }
      }

      if (isHtml) {
        if (response.ok) {
          throw new ApiError({
            message: `Route '${method} ${endpoint}' returned an HTML page (index.html fallback) instead of JSON. The backend route may not exist or is not proxied.`,
            status: 404,
            statusText: 'Not Found (SPA Fallback)',
            code: 'HTML_RESPONSE_INSTEAD_OF_JSON',
            url: endpoint,
            method,
            isHtmlResponse: true,
            rawText: trimmedText.slice(0, 300),
          });
        } else {
          const friendlyMessage = getFriendlyStatusMessage(response.status, method, endpoint);
          throw new ApiError({
            message: `${friendlyMessage} (Received HTML error page)`,
            status: response.status,
            statusText: response.statusText,
            code: 'HTML_RESPONSE_INSTEAD_OF_JSON',
            url: endpoint,
            method,
            isHtmlResponse: true,
            rawText: trimmedText.slice(0, 300),
          });
        }
      }

      // A 401 means the user JWT is no longer valid, including on admin routes.
      if (response.status === 401 && !options.skipAuthExpiredEvent) {
        try {
          localStorage.removeItem('perps_token');
          localStorage.removeItem('perps_username');
          localStorage.removeItem('perps_userId');
        } catch {}
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('perps:auth-expired', {
              detail: { url: endpoint, status: 401 },
            })
          );
        }
      }

      if (response.status === 202 && parsedJson?.status === 'pending') {
        options.onPending?.();
        try {
          sessionStorage.setItem(`perps_pending_${parsedJson.operationId}`, JSON.stringify({
            operationId: parsedJson.operationId, endpoint, method,
          }));
        } catch {}
        // Read the original operation's outcome. Never retry its mutation.
        for (let check = 0; check < 60; check++) {
          await new Promise(resolve => setTimeout(resolve, 1000));
          let operation;
          try {
            operation = await apiGetOperation(options.token ?? '', parsedJson.operationId, options.adminKey);
          } catch {
            break;
          }
          if (operation.status !== 'completed') continue;
          try { sessionStorage.removeItem(`perps_pending_${parsedJson.operationId}`); } catch {}
          if (operation.reply?.status === 'rejected') {
            throw new ApiError({
              message: operation.reply.message ?? 'Operation expired',
              status: 422, statusText: 'Rejected', code: 'VALIDATION_ERROR',
              url: endpoint, method, details: operation,
            });
          }
          if (operation.response) return operation.response as T;
          break;
        }
        throw new ApiError({
          message: 'Operation is pending', status: 202, statusText: 'Accepted',
          code: 'OPERATION_PENDING', url: endpoint, method, details: parsedJson,
        });
      }

      if (!response.ok) {
        const serverMessage =
          parsedJson?.message ||
          parsedJson?.error ||
          (!jsonParseError && typeof parsedJson === 'string' ? parsedJson : undefined);
        const friendlyMsg = getFriendlyStatusMessage(
          response.status,
          method,
          endpoint,
          serverMessage
        );

        const code: ApiErrorCode =
          response.status === 401
            ? 'UNAUTHORIZED'
            : response.status === 403
            ? 'FORBIDDEN'
            : response.status === 404
            ? 'NOT_FOUND'
            : response.status === 429
            ? 'RATE_LIMITED'
            : response.status >= 500
            ? 'SERVER_ERROR'
            : 'VALIDATION_ERROR';

        const isTransient = [429, 502, 503, 504].includes(response.status);
        if (isTransient && attempt < maxRetries) {
          attempt++;
          const jitter = Math.random() * 100;
          const delay = Math.min(initialRetryDelay * Math.pow(2, attempt) + jitter, 4000);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }

        throw new ApiError({
          message: friendlyMsg,
          status: response.status,
          statusText: response.statusText,
          code,
          url: endpoint,
          method,
          details: parsedJson,
          rawText: trimmedText,
        });
      }

      if (jsonParseError) {
        throw new ApiError({
          message: `Malformed API response: Route '${method} ${endpoint}' returned invalid JSON.`,
          status: response.status,
          statusText: response.statusText,
          code: 'INVALID_JSON_RESPONSE',
          url: endpoint,
          method,
          rawText: trimmedText.slice(0, 200),
        });
      }

      return (parsedJson !== null ? parsedJson : ({} as T)) as T;
    } catch (err: any) {
      clearTimeout(timeoutTimer);

      if (err instanceof ApiError) {
        throw err;
      }

      const isAbort = err?.name === 'AbortError' || controller.signal.aborted;
      if (isAbort) {
        throw new ApiError({
          message: method === 'GET' ? `Request timed out after ${timeoutMs}ms.` : 'Operation is pending',
          status: 408,
          statusText: 'Request Timeout',
          code: method === 'GET' ? 'TIMEOUT' : 'OPERATION_PENDING',
          url: endpoint,
          method,
        });
      }

      if (attempt < maxRetries) {
        attempt++;
        const jitter = Math.random() * 100;
        const delay = Math.min(initialRetryDelay * Math.pow(2, attempt) + jitter, 4000);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }

      throw new ApiError({
        message: method === 'GET' ? `Unable to connect to the backend server for '${method} ${endpoint}'. Please verify that the backend is running.` : 'Operation is pending',
        status: 0,
        statusText: 'Network Failure',
        code: method === 'GET' ? 'NETWORK_ERROR' : 'OPERATION_PENDING',
        url: endpoint,
        method,
        details: err,
      });
    }
  }
}

// --------------------------------------------------------------------------
// 5. Spot Exchange Feed Registry Helpers (mirrors packages/commons/exchangeRegistry.ts)
// --------------------------------------------------------------------------

export const EXCHANGE_FEED_SPECS: Record<
  ExchangeId,
  {
    name: string;
    defaultWssURL: (pair: string) => string;
    defaultHttpsURL: (pair: string) => string;
    wsHosts: string[];
    httpHosts: string[];
    httpPathPrefixes: string[];
    symbolHint: string;
  }
> = {
  binance: {
    name: 'Binance Spot',
    defaultWssURL: () => 'wss://stream.binance.com:9443/ws',
    defaultHttpsURL: (pair) => `https://api.binance.com/api/v3/trades?symbol=${pair}`,
    wsHosts: ['stream.binance.com', 'stream.binance.us', 'data-stream.binance.vision'],
    httpHosts: ['api.binance.com', 'api.binance.us', 'data-api.binance.vision'],
    httpPathPrefixes: ['/api/v3/trades', '/api/v3/ticker/price'],
    symbolHint: 'uppercase pair without separator (e.g. SOLUSDC or BTCUSDT)',
  },
  backpack: {
    name: 'Backpack Spot',
    defaultWssURL: () => 'wss://ws.backpack.exchange/',
    defaultHttpsURL: (pair) => `https://api.backpack.exchange/api/v1/trades?symbol=${pair}`,
    wsHosts: ['ws.backpack.exchange'],
    httpHosts: ['api.backpack.exchange'],
    httpPathPrefixes: ['/api/v1/trades', '/api/v1/ticker'],
    symbolHint: 'spot pair with underscore (e.g. SOL_USDC or BTC_USDC)',
  },
};

export function validateFeedsClient(feeds: MarketFeedConfig[]): string | null {
  if (!Array.isArray(feeds) || feeds.length === 0) {
    return 'At least one spot exchange feed is required.';
  }
  const seen = new Set<ExchangeId>();
  let totalWeight = 0;

  for (let i = 0; i < feeds.length; i++) {
    const f = feeds[i];
    if (seen.has(f.exchange)) {
      return `Duplicate exchange "${f.exchange}" is not allowed in the same market.`;
    }
    seen.add(f.exchange);

    if (!Number.isFinite(f.weight) || f.weight <= 0 || f.weight > 100) {
      return `Feed #${i + 1} (${f.exchange}) weight must be between 0 and 100.`;
    }
    totalWeight += Math.round(f.weight * 10000);

    const spec = EXCHANGE_FEED_SPECS[f.exchange];
    try {
      const httpUrl = new URL(f.httpsURL.trim());
      if (!spec.httpHosts.includes(httpUrl.hostname.toLowerCase())) {
        return `Feed #${i + 1} (${f.exchange}) httpsURL host must be one of: ${spec.httpHosts.join(', ')}`;
      }
      if (!spec.httpPathPrefixes.some((p) => httpUrl.pathname.startsWith(p))) {
        return `Feed #${i + 1} (${f.exchange}) httpsURL path must start with ${spec.httpPathPrefixes.join(' or ')}`;
      }
      if (!httpUrl.searchParams.get('symbol')?.trim()) {
        return `Feed #${i + 1} (${f.exchange}) httpsURL must include ?symbol=...`;
      }
    } catch {
      return `Feed #${i + 1} (${f.exchange}) httpsURL is not a valid URL.`;
    }

    try {
      const wsUrl = new URL(f.wssURL.trim());
      if (!spec.wsHosts.includes(wsUrl.hostname.toLowerCase())) {
        return `Feed #${i + 1} (${f.exchange}) wssURL host must be one of: ${spec.wsHosts.join(', ')}`;
      }
    } catch {
      return `Feed #${i + 1} (${f.exchange}) wssURL is not a valid URL.`;
    }
  }

  if (totalWeight !== 100 * 10000) {
    return 'Sum of all feed weights must strictly equal 100.';
  }
  return null;
}

// --------------------------------------------------------------------------
// 6. High-level API Service Methods
// --------------------------------------------------------------------------

// 1. POST /auth/signup
export async function apiSignUp(username: string, email: string, password: string) {
  return request<{ status: string; message: string; id?: string }>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ username, email, password }),
  });
}

// 2. POST /auth/signin
export async function apiSignIn(username: string, password: string) {
  return request<{ status: string; message: string; token: string }>('/auth/signin', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

// 3. GET /markets (public catalog)
export async function apiGetMarkets() {
  return request<{
    status: string;
    message?: string;
    markets?: MarketCatalogItem[];
  }>('/markets', {
    method: 'GET',
    retry: 1,
  });
}

// 4. GET /dashboard
export async function apiGetDashboard(token: string) {
  return request<{
    status: string;
    message?: string;
    balance?: string;
    availableMargin?: string;
    unrealizedPnl?: string;
    markets?: MarketCatalogItem[];
  }>('/dashboard', {
    method: 'GET',
    token,
    retry: 1,
  });
}

export async function apiGetAccount(token: string) {
  return request<{
    status: string;
    user: { id: string; username: string; email: string };
    account: UserSnapshotEvent;
  }>('/account', { method: 'GET', token, retry: 1 });
}

// 4. POST /onramp
export async function apiOnramp(token: string, amount: string, onPending?: () => void) {
  return request<{ status: string; message: string }>('/onramp', {
    onPending,
    method: 'POST',
    token,
    body: JSON.stringify({ amount: String(amount) }),
  });
}

// 5. POST /orders
export async function apiCreateOrder(
  token: string,
  params: {
    marketId: string;
    orderType: 'limit' | 'market';
    side: 'buy' | 'sell';
    qty: string | number;
    leverage: string | number;
    time_in_force?: OrderTimeInForce;
    price?: string | number;
  },
  onPending?: () => void,
) {
  const body: Record<string, string> = {
    marketId: params.marketId,
    orderType: params.orderType,
    side: params.side,
    qty: String(params.qty),
    leverage: String(params.leverage),
  };
  if (params.time_in_force) {
    body.time_in_force = params.time_in_force;
  }
  if (params.orderType === 'limit' && params.price !== undefined) {
    body.price = String(params.price);
  }

  return request<{
    status: string;
    message: string;
    orderId?: string;
    initialMargin?: string;
    orderStatus?: 'Open' | 'PartiallyFilled' | 'Filled' | 'Closed';
    filledQty?: string;
    remainingQty?: string;
  }>('/orders', {
    onPending,
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

// 6. DELETE /orders
export async function apiCancelOrder(token: string, marketId: string, orderId: string, onPending?: () => void) {
  return request<{ status: string; message: string }>('/orders', {
    onPending,
    method: 'DELETE',
    token,
    body: JSON.stringify({ marketId, orderId }),
  });
}

// 7. GET /positions/open & GET /positions/open/:marketId
export async function apiGetOpenPositions(token: string, marketId?: string) {
  const endpoint = marketId
    ? `/positions/open/${encodeURIComponent(marketId)}`
    : '/positions/open';
  return request<{
    status: string;
    positions: EnginePosition[];
  }>(endpoint, {
    method: 'GET',
    token,
    retry: 1,
  });
}

// 8. GET /risk/insurance-fund
export async function apiGetInsuranceFund() {
  return request<{
    status: string;
    insuranceFund: InsuranceFundSnapshot;
  }>('/risk/insurance-fund', {
    method: 'GET',
    retry: 1,
  });
}

// 9. GET /risk/liquidations
export async function apiGetLiquidations(
  token: string,
  params?: { marketId?: string; limit?: number }
) {
  const qs = new URLSearchParams();
  if (params?.marketId) qs.set('marketId', params.marketId);
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return request<{
    status: string;
    liquidations: LiquidationRecord[];
  }>(`/risk/liquidations${query ? `?${query}` : ''}`, {
    method: 'GET',
    token,
    retry: 1,
  });
}

// 10. POST /admin/market
export async function apiAdminCreateMarket(
  token: string,
  adminSecret: string,
  params: {
    slug: string;
    symbol: string;
    imageUrl: string;
    feeds: MarketFeedConfig[];
  },
  onPending?: () => void,
) {
  return request<{ status: string; message: string; marketId?: string }>('/admin/market', {
    onPending,
    method: 'POST',
    token,
    adminKey: adminSecret,
    body: JSON.stringify(params),
  });
}

// 11. POST /admin/market/:marketId/retry
export async function apiAdminRetryMarket(token: string, adminSecret: string, marketId: string, onPending?: () => void) {
  return request<{ status: string; message: string; marketId?: string }>(
    `/admin/market/${encodeURIComponent(marketId)}/retry`,
    {
      onPending,
      method: 'POST',
      token,
    adminKey: adminSecret,
      body: JSON.stringify({}),
    }
  );
}

// 12. POST /admin/markets/launch
export async function apiAdminLaunchMarket(token: string, adminSecret: string, marketId: string, onPending?: () => void) {
  return request<{ status: string; message: string }>('/admin/markets/launch', {
    onPending,
    method: 'POST',
    token,
    adminKey: adminSecret,
    body: JSON.stringify({ marketId }),
  });
}

// Polling this endpoint observes the original operation; it never resubmits it.
export function apiGetOperation(token: string, operationId: string, adminKey?: string) {
  return request<{
    status: 'pending' | 'completed';
    message?: string;
    response?: Record<string, unknown>;
    reply?: { status: 'accepted' | 'rejected'; message?: string; code?: string; result?: unknown };
  }>(`/operations/${encodeURIComponent(operationId)}`, {
    token, adminKey, retry: false,
  });
}

export function apiGetCurrentUser(token: string) {
  return request<{ status: string; user: { id: string; username: string; email: string; isAdmin: boolean } }>('/auth/me', { token });
}

export async function apiGetMarketTrades(
  marketId: string,
  limit = 50
): Promise<Trade[]> {
  const qs = new URLSearchParams({ limit: String(limit) });
  const res = await request<{
    status: string;
    trades?: Array<{
      id: string;
      marketId: string;
      symbol: string;
      price: number;
      size: number;
      side: 'buy' | 'sell';
      time: string;
    }>;
  }>(`/markets/${encodeURIComponent(marketId)}/trades?${qs.toString()}`, {
    method: 'GET',
    retry: 1,
  });

  return (res.trades ?? [])
    .filter(
      (t) =>
        typeof t.id === 'string' &&
        Number.isFinite(Number(t.price)) &&
        Number(t.price) > 0 &&
        Number.isFinite(Number(t.size)) &&
        Number(t.size) > 0
    )
    .map((t) => {
      const timestampMs = parseTradeTimestampMs(t.time);
      return {
        id: t.id,
        marketId: t.marketId,
        symbol: t.symbol,
        price: Number(t.price),
        size: Number(t.size),
        side: t.side === 'sell' ? 'sell' : 'buy',
        time: formatTradeTime(t.time, timestampMs),
        timestampMs,
      };
    });
}

export async function apiGetMarketCandles(
  marketId: string,
  timeframe: ChartTimeframe,
  params?: { from?: number; to?: number; limit?: number }
): Promise<ChartCandleWithVolume[]> {
  const qs = new URLSearchParams({ timeframe });
  if (params?.from !== undefined) qs.set('from', String(params.from));
  if (params?.to !== undefined) qs.set('to', String(params.to));
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));

  const res = await request<{
    status: string;
    timeframe: ChartTimeframe;
    candles?: Array<{
      time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume?: number;
    }>;
  }>(`/markets/${encodeURIComponent(marketId)}/candles?${qs.toString()}`, {
    method: 'GET',
    retry: 1,
  });

  return (res.candles ?? []).map((bar) => ({
    time: Number(bar.time) as UTCTimestamp,
    open: Number(bar.open),
    high: Number(bar.high),
    low: Number(bar.low),
    close: Number(bar.close),
    volume:
      typeof bar.volume === 'number' && Number.isFinite(bar.volume)
        ? bar.volume
        : 0,
  }));
}
