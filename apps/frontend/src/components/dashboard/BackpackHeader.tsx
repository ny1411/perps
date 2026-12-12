import React, { useState } from "react";
import { LogOut, Plus, Radio, ShieldCheck, User } from "lucide-react";
import { Seek } from "../ui/interactions";
import { formatPrice, type MarketInfo } from "../../types/exchange";
interface BackpackHeaderProps {
  markets: MarketInfo[];
  onSelectMarket: (m: MarketInfo) => void;
  token: string | null;
  username: string | null;
  balance?: number;
  isWsConnected?: boolean;
  isAdmin?: boolean;
  onOpenSignIn: () => void;
  onOpenSignUp: () => void;
  onOpenDeposit: () => void;
  onOpenAdmin: () => void;
  onOpenProfile?: () => void;
  onLogout: () => void;
  onNavigateToLanding?: () => void;
}
export const BackpackHeader: React.FC<BackpackHeaderProps> = (p) => {
  const [query, setQuery] = useState("");
  const results = p.markets.filter((m) =>
    `${m.symbol} ${m.baseAsset}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <header className="exchange-header">
      <button
        className="dashboard-logo"
        aria-label="Return to home"
        onClick={p.onNavigateToLanding}
      >
        <img src="/assets/logo.webp" alt="Intelligence" />
      </button>
      <div className="header-actions">
        <Seek query={query} onChange={setQuery}>
          {results.length ? (
            results.map((m) => (
              <button
                key={m.id}
                onClick={() => {
                  p.onSelectMarket(m);
                  setQuery("");
                }}
              >
                <strong>{m.symbol}</strong>
                <span>${formatPrice(m.markPrice)}</span>
              </button>
            ))
          ) : (
            <p>No matching markets</p>
          )}
        </Seek>
        {p.token ? (
          <>
            <button className="primary-button small" onClick={p.onOpenDeposit}>
              <Plus size={15} /> Deposit
            </button>
            {p.isAdmin && (
              <button
                className="icon-button"
                aria-label="Administration"
                onClick={p.onOpenAdmin}
              >
                <ShieldCheck size={18} />
              </button>
            )}
            <button
              className="avatar-button"
              aria-label="Open account"
              onClick={p.onOpenProfile}
            >
              {p.username?.[0]?.toUpperCase() || <User size={16} />}
            </button>
            <button
              className="icon-button"
              aria-label="Log out"
              onClick={p.onLogout}
            >
              <LogOut size={16} />
            </button>
          </>
        ) : (
          <>
            <button className="quiet-button" onClick={p.onOpenSignIn}>
              Log in
            </button>
            <button className="primary-button small" onClick={p.onOpenSignUp}>
              Sign up
            </button>
          </>
        )}
      </div>
    </header>
  );
};
