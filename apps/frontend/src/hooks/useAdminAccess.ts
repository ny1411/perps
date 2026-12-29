import { useCallback, useEffect, useState } from 'react';
import { ApiError, isTokenValid } from '../services/api';
import { useCurrentUserQuery } from './useExchangeQueries';

export type AdminAccessStatus = 'loading' | 'allowed' | 'denied' | 'error';

export type AdminRouteDecision =
  | 'allow'
  | 'loading'
  | 'redirect-home'
  | 'redirect-dashboard'
  | 'error';

export function resolveAdminRouteDecision(params: {
  isAuthenticated: boolean;
  status: AdminAccessStatus;
}): AdminRouteDecision {
  if (!params.isAuthenticated) {
    return 'redirect-home';
  }
  if (params.status === 'loading') {
    return 'loading';
  }
  if (params.status === 'allowed') {
    return 'allow';
  }
  if (params.status === 'error') {
    return 'error';
  }
  return 'redirect-dashboard';
}

export function canShowAdminControls(status: AdminAccessStatus): boolean {
  return status === 'allowed';
}

function readStoredToken(): string | null {
  try {
    return localStorage.getItem('perps_token');
  } catch {
    return null;
  }
}

export function useAdminAccess(explicitToken?: string | null) {
  const [storedToken, setStoredToken] = useState<string | null>(() => readStoredToken());

  useEffect(() => {
    if (explicitToken !== undefined) return;
    const sync = () => setStoredToken(readStoredToken());
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'perps_token' || e.key === null) sync();
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('perps:auth-changed', sync);
    window.addEventListener('perps:auth-expired', sync);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('perps:auth-changed', sync);
      window.removeEventListener('perps:auth-expired', sync);
    };
  }, [explicitToken]);

  const token = explicitToken !== undefined ? explicitToken : storedToken;
  const hasValidToken = Boolean(token && isTokenValid(token));
  const { data, isPending, isError, error, refetch } = useCurrentUserQuery(
    hasValidToken ? token : null
  );

  let status: AdminAccessStatus;
  if (!hasValidToken) {
    status = 'denied';
  } else if (data) {
    status = data.user.isAdmin === true ? 'allowed' : 'denied';
  } else if (isError) {
    status =
      error instanceof ApiError && (error.status === 401 || error.status === 403)
        ? 'denied'
        : 'error';
  } else if (isPending) {
    status = 'loading';
  } else {
    status = 'denied';
  }

  const refresh = useCallback(async () => {
    if (explicitToken === undefined) {
      setStoredToken(readStoredToken());
    }
    if (hasValidToken) {
      await refetch();
    }
  }, [explicitToken, hasValidToken, refetch]);

  return {
    status,
    isAdmin: canShowAdminControls(status),
    refresh,
  };
}
