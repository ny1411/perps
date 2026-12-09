import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, apiGetCurrentUser, isTokenValid } from '../services/api';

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

export function useAdminAccess(explicitToken?: string | null) {
  const resolveToken = useCallback(() => {
    if (explicitToken !== undefined) {
      return explicitToken;
    }
    try {
      return localStorage.getItem('perps_token');
    } catch {
      return null;
    }
  }, [explicitToken]);

  const [status, setStatus] = useState<AdminAccessStatus>(() => {
    const initialToken = resolveToken();
    return initialToken && isTokenValid(initialToken) ? 'loading' : 'denied';
  });

  const revisionRef = useRef(0);
  const verifiedTokenRef = useRef<string | null>(null);

  const checkAccess = useCallback(async () => {
    const token = resolveToken();
    const revision = ++revisionRef.current;

    if (!token || !isTokenValid(token)) {
      verifiedTokenRef.current = null;
      setStatus('denied');
      return;
    }

    if (verifiedTokenRef.current !== token) {
      setStatus('loading');
    }

    try {
      const { user } = await apiGetCurrentUser(token);
      if (revisionRef.current !== revision) {
        return;
      }
      if (user.isAdmin === true) {
        verifiedTokenRef.current = token;
        setStatus('allowed');
      } else {
        verifiedTokenRef.current = null;
        setStatus('denied');
      }
    } catch (err) {
      if (revisionRef.current !== revision) {
        return;
      }
      verifiedTokenRef.current = null;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setStatus('denied');
      } else {
        setStatus('error');
      }
    }
  }, [resolveToken]);

  useEffect(() => {
    void checkAccess();

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'perps_token' || e.key === null) {
        void checkAccess();
      }
    };
    const handleAuthExpired = () => {
      revisionRef.current += 1;
      verifiedTokenRef.current = null;
      setStatus('denied');
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('perps:auth-expired', handleAuthExpired);
    return () => {
      revisionRef.current += 1;
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('perps:auth-expired', handleAuthExpired);
    };
  }, [checkAccess]);

  return {
    status,
    isAdmin: canShowAdminControls(status),
    refresh: checkAccess,
  };
}
