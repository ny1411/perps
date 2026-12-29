import { useEffect, useRef } from 'react';
import { useLiquidationsQuery } from '../hooks/useExchangeQueries';
import { decodeJwt } from '../services/api';
import { notify } from './ui/interactions';

// One account-scoped observer shares the cached liquidations query; initial history is never replayed.
export function AccountNotifications({ token }: { token: string | null }) {
  const seenRef = useRef<Set<string>>(new Set());
  const seededRef = useRef(false);
  const lastTokenRef = useRef<string | null>(token);

  if (lastTokenRef.current !== token) {
    lastTokenRef.current = token;
    seenRef.current.clear();
    seededRef.current = false;
  }

  const { data: liquidations } = useLiquidationsQuery(token, 50, { poll: true });

  useEffect(() => {
    if (!token || !liquidations) return;

    const userId = decodeJwt(token)?.userId;
    for (const record of liquidations) {
      const fresh = !seenRef.current.has(record.id);
      seenRef.current.add(record.id);
      if (!seededRef.current || !fresh) continue;

      if (record.userId === userId) {
        notify(
          `${record.symbol}: ${record.side} position liquidated (${record.qty})`,
          'error'
        );
      }
      const match = record.adlMatches?.find((m) => m.userId === userId);
      if (match) {
        notify(
          `${record.symbol}: position auto-deleveraged (${match.qty})`,
          'error'
        );
      }
    }
    seededRef.current = true;
  }, [token, liquidations]);

  return null;
}
