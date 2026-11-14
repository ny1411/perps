const API_BASE = '';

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

// 1. POST /auth/signup
export async function apiSignUp(username: string, email: string, password: string) {
  const res = await fetch(`${API_BASE}/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Signup failed');
  return data;
}

// 2. POST /auth/signin
export async function apiSignIn(username: string, password: string) {
  const res = await fetch(`${API_BASE}/auth/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Invalid credentials');
  return data;
}

// 3. POST /onramp
export async function apiOnramp(token: string, amount: string) {
  const res = await fetch(`${API_BASE}/onramp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      token: token,
    },
    body: JSON.stringify({ amount: String(amount) }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Deposit failed');
  return data;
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

  const res = await fetch(`${API_BASE}/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      token: token,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Order rejected');
  return data;
}

// 5. DELETE /orders
export async function apiCancelOrder(token: string, marketId: string, orderId: string) {
  const res = await fetch(`${API_BASE}/orders`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      token: token,
    },
    body: JSON.stringify({ marketId, orderId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Cancel failed');
  return data;
}

// 6. POST /admin/market
export async function apiAdminCreateMarket(
  adminSecret: string,
  params: {
    slug: string;
    imageUrl: string;
    wssURL: string;
    httpsURL: string;
  }
) {
  const res = await fetch(`${API_BASE}/admin/market`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      token: adminSecret,
    },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Market creation failed');
  return data;
}

// 7. POST /admin/market/:marketId/retry
export async function apiAdminRetryMarket(adminSecret: string, marketId: string) {
  const res = await fetch(`${API_BASE}/admin/market/${marketId}/retry`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      token: adminSecret,
    },
    body: JSON.stringify({}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Market retry failed');
  return data;
}

// 8. POST /admin/markets/launch
export async function apiAdminLaunchMarket(adminSecret: string, marketId: string) {
  const res = await fetch(`${API_BASE}/admin/markets/launch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      token: adminSecret,
    },
    body: JSON.stringify({ marketId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Market launch failed');
  return data;
}
