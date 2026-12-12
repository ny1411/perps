import { useEffect } from "react";
import { apiGetLiquidations, decodeJwt } from "../services/api";
import { notify } from "./ui/interactions";

// One account-scoped observer survives route changes; initial history is never replayed.
export function AccountNotifications({ token }: { token: string | null }) {
  useEffect(() => {
    if (!token) return;
    let cancelled = false,
      running = false,
      seeded = false;
    const seen = new Set<string>();
    const userId = decodeJwt(token)?.userId;
    const poll = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        const result = await apiGetLiquidations(token, { limit: 50 });
        if (cancelled) return;
        for (const record of result.liquidations) {
          const fresh = !seen.has(record.id);
          seen.add(record.id);
          if (!seeded || !fresh) continue;
          if (record.userId === userId)
            notify(
              `${record.symbol}: ${record.side} position liquidated (${record.qty})`,
              "error",
            );
          const match = record.adlMatches?.find((m) => m.userId === userId);
          if (match)
            notify(
              `${record.symbol}: position auto-deleveraged (${match.qty})`,
              "error",
            );
        }
        seeded = true;
      } catch {
        /* Transient feed failures must not create fabricated account events. */
      } finally {
        running = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token]);
  return null;
}
