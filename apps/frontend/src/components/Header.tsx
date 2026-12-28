import { SelectMenu } from "./ui/interactions";
import React from "react";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import {
  formatPrice,
  type MarketInfo,
  type UserSession,
} from "../types/exchange";
import { BackpackHeader } from "./dashboard/BackpackHeader";
interface HeaderProps {
  currentMarket: MarketInfo | null;
  availableMarkets: MarketInfo[];
  onSelectMarket: (market: MarketInfo) => void;
  userSession: UserSession;
  isAdmin?: boolean;
  onOpenAuth: () => void;
  onOpenSignUp?: () => void;
  onOpenDeposit: () => void;
  onOpenAdmin: () => void;
  onOpenProfile?: () => void;
  onLogout: () => void;
  onBackToLanding: () => void;
  onOpenDashboard?: () => void;
  isWsConnected: boolean;
  oracleHealthy?: boolean;
}

export const Header: React.FC<HeaderProps> = (p) => {
  const market = p.currentMarket;
  const oracleHealthy = p.oracleHealthy ?? market?.isOracleHealthy;
  return (
    <div className="terminal-head">
      <BackpackHeader
        markets={p.availableMarkets}
        onSelectMarket={p.onSelectMarket}
        token={p.userSession.token}
        username={p.userSession.username}
        balance={p.userSession.balance}
        isWsConnected={p.isWsConnected}
        isAdmin={p.isAdmin}
        onOpenSignIn={p.onOpenAuth}
        onOpenSignUp={p.onOpenSignUp ?? p.onOpenAuth}
        onOpenDeposit={p.onOpenDeposit}
        onOpenAdmin={p.onOpenAdmin}
        onOpenProfile={p.onOpenProfile}
        onLogout={p.onLogout}
        onNavigateToLanding={p.onBackToLanding}
      />
      <div className="terminal-market-bar">
        <button
          className="icon-button"
          aria-label="Back to dashboard"
          onClick={p.onOpenDashboard || p.onBackToLanding}
        >
          <ArrowLeft size={18} />
        </button>
        <div className="terminal-market-select">
          <span className="coin">
            {market?.baseAsset === "BTC"
              ? "\u20bf"
              : market?.baseAsset.slice(0, 1) || "\u2014"}
          </span>
          <SelectMenu
            aria-label="Select trading market"
            value={market?.id || ""}
            onChange={(e) => {
              const next = p.availableMarkets.find(
                (m) => m.id === e.target.value,
              );
              if (next) p.onSelectMarket(next);
            }}
          >
            {!market && <option value="">Select market</option>}
            {p.availableMarkets.map((m) => (
              <option key={m.id} value={m.id}>
                {m.symbol}
              </option>
            ))}
          </SelectMenu>
          <span className="tag">{market?.maxLeverage || "\u2014"}x</span>
        </div>
        <strong className="market-mark">
          {market?.markPrice ? `$${formatPrice(market.markPrice)}` : "\u2014"}
        </strong>
        <div className="market-stat">
          <span>Index price</span>
          <strong>
            {market?.indexPrice
              ? `$${formatPrice(market.indexPrice)}`
              : "\u2014"}
          </strong>
        </div>
        <div className="market-stat">
          <span>Funding / Countdown</span>
          <strong className="green">
            {market
              ? `${(market.fundingRate * 100).toFixed(4)}% / ${market.fundingCountdown}`
              : "\u2014"}
          </strong>
        </div>
        <div className="market-stat">
          <span>Margin mode</span>
          <strong>Isolated</strong>
        </div>
        {oracleHealthy === false && (
          <span className="oracle-warning">
            <ShieldAlert size={14} /> Oracle paused
          </span>
        )}
      </div>
    </div>
  );
};
