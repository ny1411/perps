const API_BASE = '';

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

export async function apiOnramp(token: string, amount: string) {
  const res = await fetch(`${API_BASE}/onramp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      token: token,
    },
    body: JSON.stringify({ amount }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Deposit failed');
  return data;
}

export async function apiCreateOrder(
  token: string,
  params: {
    marketId: string;
    orderType: 'limit' | 'market';
    side: 'buy' | 'sell';
    qty: string;
    leverage: string;
    price?: string;
  }
) {
  const body: any = {
    marketId: params.marketId,
    orderType: params.orderType,
    side: params.side,
    qty: params.qty,
    leverage: params.leverage,
  };
  if (params.orderType === 'limit' && params.price) {
    body.price = params.price;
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
