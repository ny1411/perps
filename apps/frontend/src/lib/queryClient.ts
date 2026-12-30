import { QueryClient } from '@tanstack/react-query';
import { decodeJwt, isTokenValid } from '../services/api';

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}

export const queryClient = createAppQueryClient();

export const exchangeKeys = {
  authMe: (token: string | null) => ['auth', 'me', token] as const,
  markets: () => ['markets'] as const,
  marketTrades: (marketId: string | null, limit = 50) =>
    ['markets', 'trades', marketId, limit] as const,
  marketCandles: (marketId: string | null, timeframe: string) =>
    ['markets', 'candles', marketId, timeframe] as const,
  account: (userId: string | null) => ['account', userId] as const,
  insuranceFund: () => ['risk', 'insurance-fund'] as const,
  liquidations: (limit = 50) => ['risk', 'liquidations', limit] as const,
};

export function getUserIdFromToken(token: string | null): string | null {
  if (!token || !isTokenValid(token)) return null;
  const decoded = decodeJwt(token);
  if (typeof decoded?.userId === 'string' && decoded.userId.trim()) {
    return decoded.userId.trim();
  }
  if (typeof decoded?.userId === 'number' && Number.isFinite(decoded.userId)) {
    return String(decoded.userId);
  }
  try {
    const stored = localStorage.getItem('perps_userId');
    return stored && stored.trim() ? stored.trim() : null;
  } catch {
    return null;
  }
}
