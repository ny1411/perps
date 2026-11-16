export const API_BASE = '';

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
  if (token.startsWith('mock-')) return true;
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
  retry?: boolean | number;
  retryDelayMs?: number;
  token?: string | null;
}

export async function request<T = any>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const fullUrl = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint}`;
  const timeoutMs = options.timeoutMs ?? 10000;
  const maxRetries =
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

      // Safe Response Parsing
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

      // Attempt safe JSON parse if not HTML
      let parsedJson: any = null;
      let jsonParseError = false;
      if (!isHtml && trimmedText) {
        try {
          parsedJson = JSON.parse(trimmedText);
        } catch {
          jsonParseError = true;
        }
      }

      // Handle HTML responses (e.g. Vite SPA index.html fallback or Nginx 502 HTML)
      if (isHtml) {
        if (response.ok) {
          // Status 200, but HTML body -> Client-side SPA fallback route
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
          // Status 4xx or 5xx with HTML error page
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

      // Handle 401 Unauthorized globally
      if (response.status === 401) {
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

      // Handle HTTP Error Statuses (!response.ok)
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

        // Check if transient error eligible for retry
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

      // Safe JSON parse failure for 2xx response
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
          message: `Request to '${method} ${endpoint}' timed out after ${timeoutMs}ms. The server took too long to respond.`,
          status: 408,
          statusText: 'Request Timeout',
          code: 'TIMEOUT',
          url: endpoint,
          method,
        });
      }

      // Network failures (e.g. Failed to fetch, offline)
      if (attempt < maxRetries) {
        attempt++;
        const jitter = Math.random() * 100;
        const delay = Math.min(initialRetryDelay * Math.pow(2, attempt) + jitter, 4000);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }

      throw new ApiError({
        message: `Unable to connect to the backend server for '${method} ${endpoint}'. Please verify that the backend is running.`,
        status: 0,
        statusText: 'Network Failure',
        code: 'NETWORK_ERROR',
        url: endpoint,
        method,
        details: err,
      });
    }
  }
}

// --------------------------------------------------------------------------
// 5. High-level API Service Methods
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

// 3. POST /onramp
export async function apiOnramp(token: string, amount: string) {
  return request<{ status: string; message: string }>('/onramp', {
    method: 'POST',
    token,
    body: JSON.stringify({ amount: String(amount) }),
  });
}

// 4. POST /orders
export async function apiCreateOrder(
  token: string,
  params: {
    marketId: string;
    orderType: 'limit' | 'market';
    side: 'buy' | 'sell';
    qty: string | number;
    leverage: string | number;
    price?: string | number;
  }
) {
  const body: Record<string, string> = {
    marketId: params.marketId,
    orderType: params.orderType,
    side: params.side,
    qty: String(params.qty),
    leverage: String(params.leverage),
  };
  if (params.orderType === 'limit' && params.price !== undefined) {
    body.price = String(params.price);
  }

  return request<{
    status: string;
    message: string;
    orderId?: string;
    initialMargin?: string;
  }>('/orders', {
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

// 5. DELETE /orders
export async function apiCancelOrder(token: string, marketId: string, orderId: string) {
  return request<{ status: string; message: string }>('/orders', {
    method: 'DELETE',
    token,
    body: JSON.stringify({ marketId, orderId }),
  });
}

// 6. POST /admin/market
export async function apiAdminCreateMarket(
  adminSecret: string,
  params: {
    slug: string;
    symbol: string;
    imageUrl: string;
    wssURL: string;
    httpsURL: string;
  }
) {
  return request<{ status: string; message: string; marketId?: string }>('/admin/market', {
    method: 'POST',
    token: adminSecret,
    body: JSON.stringify(params),
  });
}

// 7. POST /admin/market/:marketId/retry
export async function apiAdminRetryMarket(adminSecret: string, marketId: string) {
  return request<{ status: string; message: string }>(
    `/admin/market/${encodeURIComponent(marketId)}/retry`,
    {
      method: 'POST',
      token: adminSecret,
      body: JSON.stringify({}),
    }
  );
}

// 8. POST /admin/markets/launch
export async function apiAdminLaunchMarket(adminSecret: string, marketId: string) {
  return request<{ status: string; message: string }>('/admin/markets/launch', {
    method: 'POST',
    token: adminSecret,
    body: JSON.stringify({ marketId }),
  });
}

// 9. GET /dashboard (Optional backend route with graceful fallback)
export async function apiGetDashboard(token: string) {
  return request<{
    status: string;
    message?: string;
    balance?: string;
    availableMargin?: string;
    unrealizedPnl?: string;
    markets?: import('../types/exchange').MarketCatalogItem[];
  }>(
    '/dashboard',
    {
      method: 'GET',
      token,
      retry: false,
    }
  );
}
