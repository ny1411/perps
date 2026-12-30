import React, { useRef, useState } from "react";
import { ArrowDown, ArrowUpRight, RefreshCw } from "lucide-react";
import { type MarketInfo, formatPrice } from "../../types/exchange";
import { AreaSparkline } from "./AreaSparkline";

export function MarketCards({
  markets,
  onSelect,
  onRefresh,
}: {
  markets: MarketInfo[];
  onSelect: (m: MarketInfo) => void;
  onRefresh: () => Promise<void>;
}) {
  const start = useRef<number | null>(null);
  const dragged = useRef(false);
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onRefresh();
    } finally {
      setBusy(false);
      setPull(0);
    }
  };
  return (
    <section className="market-cards-section">
      <div className="section-heading">
        <h2>
          On your radar<span className="muted"> / Perpetuals</span>
        </h2>
        <button
          className="quiet-button"
          onClick={() => void refresh()}
          disabled={busy}
        >
          <RefreshCw size={14} className={busy ? "spin" : ""} /> Refresh
        </button>
      </div>
      <div className="pull-indicator" style={{ height: pull }}>
        <ArrowDown size={16} /> Pull to refresh
      </div>
      <div
        className="market-card-grid"
        onPointerDown={(e) => {
          if (e.button === 0) {
            start.current = e.clientY;
            dragged.current = false;
          }
        }}
        onPointerMove={(e) => {
          if (start.current !== null) {
            if (Math.abs(e.clientY - start.current) > 10)
              dragged.current = true;
            setPull(
              Math.min(64, Math.max(0, (e.clientY - start.current) * 0.45)),
            );
          }
        }}
        onPointerUp={() => {
          start.current = null;
          if (pull > 40) void refresh();
          else setPull(0);
        }}
        onPointerCancel={() => {
          start.current = null;
          setPull(0);
        }}
        onPointerLeave={() => {
          start.current = null;
          setPull(0);
        }}
        style={{ transform: `translateY(${pull / 4}px)` }}
      >
        {markets.slice(0, 4).map((m) => {
          const history = m.priceHistory || [];
          const displayPrice =
            m.markPrice > 0 ? m.markPrice : (history[history.length - 1] ?? 0);
          const change =
            m.change24h !== undefined && m.change24h !== null
              ? m.change24h
              : history.length > 1 && history[0]! > 0
                ? (history[history.length - 1]! / history[0]! - 1) * 100
                : null;
          return (
            <button
              key={m.id}
              className="market-tile"
              onClick={() => {
                if (!dragged.current) onSelect(m);
              }}
            >
              <div className="market-tile-top">
                <span className={`coin coin-${m.baseAsset.toLowerCase()}`}>
                  {m.imageUrl ? (
                    <img src={m.imageUrl} alt="" />
                  ) : m.baseAsset === "BTC" ? (
                    "\u20bf"
                  ) : m.baseAsset === "SOL" ? (
                    "\u224b"
                  ) : (
                    m.baseAsset.slice(0, 1)
                  )}
                </span>
                <div>
                  <strong>{m.baseAsset}</strong>
                  <small>{m.symbol}</small>
                </div>
                <ArrowUpRight size={17} />
              </div>
              <div className="market-tile-price">
                {displayPrice > 0 ? `$${formatPrice(displayPrice)}` : "—"}
              </div>
              <span className={change !== null && change < 0 ? "red" : "green"}>
                {change === null
                  ? "Awaiting price history"
                  : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`}
                <small className="muted"> {m.change24h != null ? "24h" : "session"}</small>
              </span>
              <div className="tile-spark">
                {history.length > 1 ? (
                  <AreaSparkline data={history} width={260} height={65} />
                ) : (
                  <span className="awaiting-line" />
                )}
              </div>
              <div className="tile-foot">
                <span>Max leverage</span>
                <strong>{m.maxLeverage}×</strong>
              </div>
            </button>
          );
        })}
        {!markets.length && (
          <div className="market-empty">
            <RefreshCw size={22} />
            <strong>Waiting for market data</strong>
            <p>Markets appear here when the exchange is connected.</p>
          </div>
        )}
      </div>
    </section>
  );
}
