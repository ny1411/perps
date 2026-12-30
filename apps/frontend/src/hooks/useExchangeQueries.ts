import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  exchangeKeys,
  getUserIdFromToken,
} from '../lib/queryClient';
import {
  apiAdminCreateMarket,
  apiAdminLaunchMarket,
  apiAdminRetryMarket,
  apiCancelOrder,
  apiCreateOrder,
  apiGetAccount,
  apiGetCurrentUser,
  apiGetInsuranceFund,
  apiGetLiquidations,
  apiGetMarketCandles,
  apiGetMarkets,
  apiGetMarketTrades,
  apiOnramp,
  isTokenValid,
} from '../services/api';
import type { ChartTimeframe } from '../lib/chartUtils';
import {
  updateMarketSocketAuth,
  useMarketStore,
  type LiveMarketStats,
} from '../stores/marketStore';
import {
  formatFundingCountdown,
  marketCatalogItemToInfo,
  type MarketCatalogItem,
  type MarketFeedConfig,
  type MarketInfo,
  type OrderTimeInForce,
  type UserSnapshotEvent,
} from '../types/exchange';

export interface AccountQueryData {
  status: string;
  user: { id: string; username: string; email: string };
  account: UserSnapshotEvent;
}

export interface CreateOrderParams {
  marketId: string;
  orderType: 'limit' | 'market';
  side: 'buy' | 'sell';
  qty: string | number;
  leverage: string | number;
  time_in_force?: OrderTimeInForce;
  price?: string | number;
}

export function useCurrentUserQuery(token: string | null) {
  const valid = Boolean(token && isTokenValid(token));
  return useQuery({
    queryKey: exchangeKeys.authMe(valid ? token : null),
    queryFn: () => apiGetCurrentUser(token!),
    enabled: valid,
    staleTime: 60_000,
    retry: false,
  });
}

export function useMarketsQuery() {
  return useQuery({
    queryKey: exchangeKeys.markets(),
    queryFn: async () => {
      const data = await apiGetMarkets();
      return data.markets ?? [];
    },
    staleTime: 30_000,
  });
}

export function useMarketTradesQuery(marketId: string | null, limit = 50) {
  return useQuery({
    queryKey: exchangeKeys.marketTrades(marketId, limit),
    queryFn: () => apiGetMarketTrades(marketId!, limit),
    enabled: Boolean(marketId),
    staleTime: 5_000,
  });
}

export function useMarketCandlesQuery(
  marketId: string | null,
  timeframe: ChartTimeframe,
  limit = 300
) {
  return useQuery({
    queryKey: exchangeKeys.marketCandles(marketId, timeframe),
    queryFn: () => apiGetMarketCandles(marketId!, timeframe, { limit }),
    enabled: Boolean(marketId),
    staleTime: timeframe === '1m' ? 5_000 : 15_000,
  });
}

export function useAccountQuery(token: string | null) {
  const userId = getUserIdFromToken(token);
  const enabled = Boolean(token && isTokenValid(token) && userId);
  return useQuery<AccountQueryData>({
    queryKey: exchangeKeys.account(userId),
    queryFn: () => apiGetAccount(token!),
    enabled,
    staleTime: 15_000,
  });
}

export function useInsuranceFundQuery() {
  return useQuery({
    queryKey: exchangeKeys.insuranceFund(),
    queryFn: async () => {
      const data = await apiGetInsuranceFund();
      return data.insuranceFund;
    },
    staleTime: 15_000,
  });
}

export function useLiquidationsQuery(
  token: string | null,
  limit = 50,
  options?: { poll?: boolean }
) {
  const enabled = Boolean(token && isTokenValid(token));
  return useQuery({
    queryKey: exchangeKeys.liquidations(limit),
    queryFn: async () => {
      const data = await apiGetLiquidations(token!, { limit });
      return data.liquidations;
    },
    enabled,
    staleTime: 4_000,
    refetchInterval: options?.poll && enabled ? 5_000 : false,
  });
}

export function applyUserSnapshotToQueryCache(
  targetClient: QueryClient,
  snapshot: UserSnapshotEvent
): void {
  targetClient.setQueryData<AccountQueryData | undefined>(
    exchangeKeys.account(snapshot.userId),
    (prev) => {
      if (!prev) {
        let fallbackUsername = '';
        try {
          fallbackUsername = localStorage.getItem('perps_username') || '';
        } catch {
          fallbackUsername = '';
        }
        return {
          status: 'success',
          user: {
            id: snapshot.userId,
            username: fallbackUsername,
            email: '',
          },
          account: snapshot,
        };
      }
      return {
        ...prev,
        account: snapshot,
      };
    }
  );
}

export function clearPrivateExchangeState(targetClient: QueryClient): void {
  targetClient.removeQueries({ queryKey: ['account'] });
  targetClient.removeQueries({ queryKey: ['risk', 'liquidations'] });
  targetClient.removeQueries({ queryKey: ['auth'] });
  useMarketStore.getState().clearSessionOrders();
  updateMarketSocketAuth(null);
}

export function logoutAndClearExchangeState(targetClient: QueryClient): void {
  try {
    localStorage.removeItem('perps_token');
    localStorage.removeItem('perps_username');
    localStorage.removeItem('perps_userId');
  } catch {
    // ignore storage access issues
  }
  updateMarketSocketAuth(null);
  targetClient.clear();
  useMarketStore.getState().reset();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('perps:auth-changed'));
  }
}

export function mergeLiveMarkets(
  catalog: readonly MarketCatalogItem[],
  statsBySymbol: Record<string, LiveMarketStats>,
  nowMs = Date.now()
): MarketInfo[] {
  return catalog.map((item) => {
    const base = marketCatalogItemToInfo(item);
    const stats = statsBySymbol[item.symbol] ?? statsBySymbol[item.id];
    if (!stats) return base;

    const basePriceHistory = base.priceHistory ?? [];
    const nextPriceHistory =
      basePriceHistory.length > 0
        ? stats.markPrice !== null && stats.markPrice > 0
          ? [...basePriceHistory.slice(0, Math.max(0, basePriceHistory.length - 1)), stats.markPrice]
          : basePriceHistory
        : stats.priceHistory;

    return {
      ...base,
      markPrice: stats.markPrice ?? base.markPrice,
      indexPrice: stats.indexPrice ?? base.indexPrice,
      lastTradedPrice: stats.lastTradedPrice ?? base.lastTradedPrice,
      isOracleHealthy: stats.isOracleHealthy ?? base.isOracleHealthy,
      fundingRate: stats.fundingRate ?? base.fundingRate,
      fundingPeriodHours: stats.fundingPeriodHours ?? base.fundingPeriodHours,
      nextFundingTime: stats.nextFundingTime ?? base.nextFundingTime,
      fundingCountdown:
        stats.nextFundingTime != null
          ? formatFundingCountdown(stats.nextFundingTime, nowMs)
          : base.fundingCountdown,
      maxLeverage: stats.maxLeverage ?? base.maxLeverage,
      priceHistory: nextPriceHistory,
    };
  });
}

export function useCreateOrderMutation(token: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      params: CreateOrderParams;
      onPending?: () => void;
    }) => {
      if (!token) {
        throw new Error('Authentication required');
      }
      return apiCreateOrder(token, input.params, input.onPending);
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['account'] });
      const filled = res.filledQty ? parseFloat(res.filledQty) : 0;
      if (filled > 0 || res.orderStatus !== 'Open') {
        void qc.invalidateQueries({ queryKey: ['risk', 'liquidations'] });
        void qc.invalidateQueries({ queryKey: exchangeKeys.insuranceFund() });
      }
    },
  });
}

export function useCancelOrderMutation(token: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      marketId: string;
      orderId: string;
      onPending?: () => void;
    }) => {
      if (!token) {
        throw new Error('Authentication required');
      }
      return apiCancelOrder(token, input.marketId, input.orderId, input.onPending);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['account'] });
    },
  });
}

export function useOnrampMutation(token: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { amount: string; onPending?: () => void }) => {
      if (!token) {
        throw new Error('Authentication required');
      }
      return apiOnramp(token, input.amount, input.onPending);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['account'] });
    },
  });
}

export function useAdminCreateMarketMutation(
  token: string | null,
  adminSecret: string
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      slug: string;
      symbol: string;
      imageUrl: string;
      feeds: MarketFeedConfig[];
      onPending?: () => void;
    }) => {
      if (!token) {
        throw new Error('Authentication required');
      }
      const { onPending, ...params } = input;
      return apiAdminCreateMarket(token, adminSecret, params, onPending);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: exchangeKeys.markets() });
    },
  });
}

export function useAdminRetryMarketMutation(
  token: string | null,
  adminSecret: string
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { marketId: string; onPending?: () => void }) => {
      if (!token) {
        throw new Error('Authentication required');
      }
      return apiAdminRetryMarket(token, adminSecret, input.marketId, input.onPending);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: exchangeKeys.markets() });
    },
  });
}

export function useAdminLaunchMarketMutation(
  token: string | null,
  adminSecret: string
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { marketId: string; onPending?: () => void }) => {
      if (!token) {
        throw new Error('Authentication required');
      }
      return apiAdminLaunchMarket(token, adminSecret, input.marketId, input.onPending);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: exchangeKeys.markets() });
      void qc.invalidateQueries({ queryKey: ['account'] });
    },
  });
}
