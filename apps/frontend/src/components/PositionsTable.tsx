import { notify } from "./ui/interactions";
import React, { useState } from 'react';
import {
  formatPrice,
  formatSize,
  formatUsd,
  type InsuranceFundSnapshot,
  type LiquidationRecord,
  type MarketInfo,
  type OpenOrder,
  type Position,
  type Trade,
  type UserBalance,
} from '../types/exchange';
import { useCancelOrderMutation } from '../hooks/useExchangeQueries';
import {
  AlertTriangle,
  CheckCircle,
  Layers,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface PositionsTableProps {
  positions: Position[];
  openOrders: OpenOrder[];
  liquidations: LiquidationRecord[];
  insuranceFund: InsuranceFundSnapshot | null;
  balances: UserBalance[];
  recentTrades: Trade[];
  marketsById: Record<string, MarketInfo>;
  token: string | null;
  onCancelOrder: (orderId: string) => void;
  onClosePosition: (pos: Position) => Promise<void>;
  onRefreshRisk?: () => void;
  onOpenDeposit: () => void;
  onOpenAuth?: () => void;
}

type TableTab =
  | 'positions'
  | 'orders'
  | 'liquidations'
  | 'insurance'
  | 'balances'
  | 'history';

export const PositionsTable: React.FC<PositionsTableProps> = ({
  positions,
  openOrders,
  liquidations,
  insuranceFund,
  balances,
  recentTrades,
  marketsById,
  token,
  onCancelOrder,
  onClosePosition,
  onRefreshRisk,
  onOpenDeposit,
  onOpenAuth,
}) => {
  const [activeTab, setActiveTab] = useState<TableTab>('positions');
  const [actionError, setActionError] = useState<string | null>(null);
  const [closingPosId, setClosingPosId] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const cancelOrderMutation = useCancelOrderMutation(token);

  const handleCancel = async (marketId: string, orderId: string) => {
    if (!token) {
      if (onOpenAuth) {
        onOpenAuth();
      } else {
        setActionError('Sign in again to cancel this order.');
      }
      return;
    }
    setActionError(null);
    setCancellingOrderId(orderId);
    try {
      await cancelOrderMutation.mutateAsync({
        marketId,
        orderId,
        onPending: () => setActionError('Operation is pending'),
      });
      setActionError(null);
      notify('Order cancelled', 'success');
      onCancelOrder(orderId);
    } catch (error: any) {
      notify(error?.message || 'Unable to cancel this order.', 'error');
      setActionError(error?.message || 'Unable to cancel this order.');
    } finally {
      setCancellingOrderId(null);
    }
  };

  const handleClose = async (pos: Position) => {
    if (!token) {
      if (onOpenAuth) {
        onOpenAuth();
      } else {
        setActionError('Sign in to close positions.');
      }
      return;
    }
    setActionError(null);
    setClosingPosId(pos.id);
    try {
      await onClosePosition(pos);
    } catch (error: any) {
      setActionError(error?.message || 'Unable to close position.');
    } finally {
      setClosingPosId(null);
    }
  };

  return (
    <div className="positions-panel flex flex-col h-full w-full bg-[#0a0b0f] border-t border-white/10  text-xs">
      {/* Tab Navigation */}
      <div className="flex items-center justify-between gap-2 px-3 border-b border-white/10 bg-[#0f1118] overflow-x-auto">
        <div className="flex items-center gap-1 whitespace-nowrap">
          <button
            type="button"
            onClick={() => setActiveTab('positions')}
            className={`py-2 px-3 border-b-2 font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'positions'
                ? 'tab-selected text-white font-semibold'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span>Positions</span>
            <span className="bg-white/10 text-zinc-300 px-1.5 rounded-full text-[10px] font-mono">
              {positions.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`py-2 px-3 border-b-2 font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'orders'
                ? 'tab-selected text-white font-semibold'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span>Open Orders</span>
            <span className="bg-white/10 text-zinc-300 px-1.5 rounded-full text-[10px] font-mono">
              {openOrders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('liquidations')}
            className={`py-2 px-3 border-b-2 font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'liquidations'
                ? 'tab-selected text-white font-semibold'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span>Liquidations &amp; ADL</span>
            <span className="bg-white/10 text-zinc-300 px-1.5 rounded-full text-[10px] font-mono">
              {liquidations.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('insurance')}
            className={`py-2 px-3 border-b-2 font-medium transition-all cursor-pointer ${
              activeTab === 'insurance'
                ? 'tab-selected text-white font-semibold'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Insurance Fund
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('balances')}
            className={`py-2 px-3 border-b-2 font-medium transition-all cursor-pointer ${
              activeTab === 'balances'
                ? 'tab-selected text-white font-semibold'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Balances
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`py-2 px-3 border-b-2 font-medium transition-all cursor-pointer ${
              activeTab === 'history'
                ? 'tab-selected text-white font-semibold'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Session Trades
          </button>
        </div>

        {onRefreshRisk && (
          <button
            type="button"
            onClick={onRefreshRisk}
            className="text-zinc-400 hover:text-white p-1.5 rounded hover:bg-white/5 transition-colors cursor-pointer flex-shrink-0"
            title="Refresh positions & risk state"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-2.5">
        {actionError && (
          <p
            role="alert"
            className="mb-2 rounded-lg border border-red-500/20 bg-red-500/10 p-2 text-red-300 text-[11px]"
          >
            {actionError}
          </p>
        )}

        {/* Positions Tab */}
        {activeTab === 'positions' && (
          <div>
            {positions.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-zinc-500 gap-2">
                <Layers className="w-7 h-7 opacity-40" />
                <span>{token ? 'No open positions' : 'Sign in to view your open positions'}</span>
                {!token && onOpenAuth && (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="mt-1 px-3 py-1 rounded bg-white text-black hover:bg-zinc-200 text-[11px] font-semibold cursor-pointer"
                  >
                    Sign in
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead>
                    <tr className="text-zinc-500 uppercase font-sans text-[10px] border-b border-white/5">
                      <th className="py-1.5 pr-3">Market</th>
                      <th className="pr-3">Side</th>
                      <th className="pr-3">Size</th>
                      <th className="pr-3">Entry</th>
                      <th className="pr-3">Mark</th>
                      <th className="pr-3">Est. Liq</th>
                      <th className="pr-3">Margin</th>
                      <th className="pr-3">Unrealized PnL</th>
                      <th className="pr-3">Funding</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {positions.map((pos) => {
                      const isLong = pos.side === 'long';
                      const isProfit = pos.pnl >= 0;
                      const marketOracleDown =
                        marketsById[pos.marketId]?.isOracleHealthy === false;
                      const isBusy = closingPosId === pos.id;
                      const funding = pos.cumulativeFunding ?? 0;
                      return (
                        <tr key={pos.id} className="hover:bg-white/[0.02]">
                          <td className="py-2 pr-3 font-bold text-white font-sans">
                            {pos.symbol}
                          </td>
                          <td className="pr-3">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                isLong
                                  ? 'bg-emerald-500/10 text-trade-green'
                                  : 'bg-red-500/10 text-trade-red'
                              }`}
                            >
                              {pos.side} {pos.leverage.toFixed(1).replace(/\.0$/, '')}x
                            </span>
                          </td>
                          <td className="pr-3">{formatSize(pos.size)}</td>
                          <td className="pr-3">${formatPrice(pos.entryPrice)}</td>
                          <td className="pr-3">${formatPrice(pos.markPrice)}</td>
                          <td className="pr-3 text-amber-400">
                            {pos.liquidationPrice > 0
                              ? `$${formatPrice(pos.liquidationPrice)}`
                              : '—'}
                          </td>
                          <td className="pr-3">{formatUsd(pos.margin)}</td>
                          <td
                            className={`pr-3 ${
                              isProfit ? 'text-trade-green' : 'text-trade-red'
                            }`}
                          >
                            {formatUsd(pos.pnl, true)} ({pos.pnlPercent >= 0 ? '+' : ''}
                            {pos.pnlPercent.toFixed(2)}%)
                          </td>
                          <td
                            className={`pr-3 ${
                              funding >= 0 ? 'text-zinc-300' : 'text-amber-300'
                            }`}
                          >
                            {formatUsd(funding, true)}
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              disabled={isBusy || marketOracleDown || !token}
                              onClick={() => handleClose(pos)}
                              title={
                                marketOracleDown
                                  ? 'Oracle unhealthy — market close paused'
                                  : 'Submit market IOC order to close position'
                              }
                              className="bg-white/10 hover:bg-white/20 text-white px-2.5 py-1 rounded text-[10px] font-sans font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                            >
                              {isBusy ? 'Closing...' : 'Close Market'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Open Orders Tab */}
        {activeTab === 'orders' && (
          <div>
            {openOrders.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-zinc-500">
                <CheckCircle className="w-7 h-7 mb-2 opacity-40" />
                <span>No open GTC orders in this session</span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead>
                    <tr className="text-zinc-500 uppercase font-sans text-[10px] border-b border-white/5">
                      <th className="py-1.5 pr-3">Time</th>
                      <th className="pr-3">Market</th>
                      <th className="pr-3">Type</th>
                      <th className="pr-3">Side</th>
                      <th className="pr-3">Price</th>
                      <th className="pr-3">Amount</th>
                      <th className="pr-3">Filled</th>
                      <th className="pr-3">Status</th>
                      <th className="text-right">Cancel</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {openOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-white/[0.02]">
                        <td className="py-2 pr-3 text-zinc-400">{ord.timestamp}</td>
                        <td className="pr-3 font-bold text-white font-sans">{ord.symbol}</td>
                        <td className="pr-3 uppercase text-zinc-300">
                          {ord.type}
                          {ord.timeInForce ? ` (${ord.timeInForce})` : ''}
                        </td>
                        <td className="pr-3">
                          <span
                            className={`font-bold uppercase ${
                              ord.side === 'buy' ? 'text-trade-green' : 'text-trade-red'
                            }`}
                          >
                            {ord.side}
                          </span>
                        </td>
                        <td className="pr-3">${formatPrice(ord.price)}</td>
                        <td className="pr-3">{formatSize(ord.qty)}</td>
                        <td className="pr-3">{formatSize(ord.filledQty)}</td>
                        <td className="pr-3">
                          <span className="bg-white/10 text-zinc-300 px-1.5 py-0.5 rounded text-[10px]">
                            {ord.status}
                          </span>
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            disabled={cancellingOrderId === ord.id}
                            onClick={() => handleCancel(ord.marketId, ord.id)}
                            aria-label={`Cancel ${ord.symbol} order`}
                            className="text-zinc-400 hover:text-red-400 transition-colors p-1 disabled:opacity-40 cursor-pointer"
                            title="Cancel order"
                          >
                            <XCircle className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Liquidations & ADL Tab */}
        {activeTab === 'liquidations' && (
          <div>
            {liquidations.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-zinc-500 gap-2">
                <AlertTriangle className="w-7 h-7 opacity-40" />
                <span>
                  {token
                    ? 'No liquidation or ADL events recorded for your account.'
                    : 'Sign in to view your liquidation and ADL events.'}
                </span>
                {!token && onOpenAuth && (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="mt-1 px-3 py-1 rounded bg-white text-black hover:bg-zinc-200 text-[11px] font-semibold cursor-pointer"
                  >
                    Sign in
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead>
                    <tr className="text-zinc-500 uppercase font-sans text-[10px] border-b border-white/5">
                      <th className="py-1.5 pr-3">Time</th>
                      <th className="pr-3">Market</th>
                      <th className="pr-3">Side</th>
                      <th className="pr-3">Qty</th>
                      <th className="pr-3">Mark / Liq</th>
                      <th className="pr-3">Book / Vault / ADL</th>
                      <th className="pr-3">Liq Fee</th>
                      <th className="pr-3">Bad Debt</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {liquidations.map((liq) => (
                      <tr key={liq.id} className="hover:bg-white/[0.02]">
                        <td className="py-2 pr-3 text-zinc-400">
                          {new Date(liq.timestamp).toLocaleTimeString()}
                        </td>
                        <td className="pr-3 font-bold text-white font-sans">{liq.symbol}</td>
                        <td className="pr-3 uppercase">
                          <span
                            className={
                              liq.side === 'long' ? 'text-trade-green' : 'text-trade-red'
                            }
                          >
                            {liq.side}
                          </span>
                        </td>
                        <td className="pr-3">{liq.qty}</td>
                        <td className="pr-3">
                          ${formatPrice(Number(liq.markPrice))} / $
                          {formatPrice(Number(liq.liquidationPrice))}
                        </td>
                        <td className="pr-3 text-zinc-300">
                          {liq.bookFilledQty} / {liq.backstopQty} / {liq.adlQty}
                        </td>
                        <td className="pr-3">${Number(liq.liquidationFee).toFixed(2)}</td>
                        <td className="pr-3 text-red-400">
                          ${Number(liq.badDebt).toFixed(2)}
                        </td>
                        <td className="text-zinc-400">{liq.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Insurance Fund Tab */}
        {activeTab === 'insurance' && (
          <div>
            {!insuranceFund ? (
              <div className="flex flex-col items-center justify-center py-8 text-zinc-500">
                <ShieldCheck className="w-7 h-7 mb-2 opacity-40" />
                <span>Insurance fund metrics unavailable.</span>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[11px]">
                <div className="rounded-xl bg-[#12141d] border border-white/10 p-3">
                  <div className="text-[10px] text-zinc-400 font-sans uppercase">
                    Fund Balance
                  </div>
                  <div className="text-sm font-bold text-emerald-400 mt-1">
                    {formatUsd(Number(insuranceFund.balance))}
                  </div>
                </div>
                <div className="rounded-xl bg-[#12141d] border border-white/10 p-3">
                  <div className="text-[10px] text-zinc-400 font-sans uppercase">
                    High-Water Mark
                  </div>
                  <div className="text-sm font-bold text-white mt-1">
                    {formatUsd(Number(insuranceFund.highWaterMark))}
                  </div>
                </div>
                <div className="rounded-xl bg-[#12141d] border border-white/10 p-3">
                  <div className="text-[10px] text-zinc-400 font-sans uppercase">
                    ADL Threshold
                  </div>
                  <div className="text-sm font-bold text-amber-400 mt-1">
                    {(Number(insuranceFund.adlThresholdRatio) * 100).toFixed(0)}% of HWM
                  </div>
                </div>
                <div className="rounded-xl bg-[#12141d] border border-white/10 p-3">
                  <div className="text-[10px] text-zinc-400 font-sans uppercase">
                    Trading Fee Inflows
                  </div>
                  <div className="text-sm font-bold text-white mt-1">
                    {formatUsd(Number(insuranceFund.totalTradingFeeInflows))}
                  </div>
                </div>
                <div className="rounded-xl bg-[#12141d] border border-white/10 p-3">
                  <div className="text-[10px] text-zinc-400 font-sans uppercase">
                    Liq Fees / Surpluses
                  </div>
                  <div className="text-xs font-semibold text-zinc-200 mt-1">
                    {formatUsd(Number(insuranceFund.totalLiquidationFees))} /{' '}
                    {formatUsd(Number(insuranceFund.totalBankruptcySurpluses))}
                  </div>
                </div>
                <div className="rounded-xl bg-[#12141d] border border-white/10 p-3">
                  <div className="text-[10px] text-zinc-400 font-sans uppercase">
                    Bad Debt Paid
                  </div>
                  <div className="text-xs font-semibold text-red-400 mt-1">
                    {formatUsd(Number(insuranceFund.totalBadDebtPaid))}
                  </div>
                </div>
                <div className="rounded-xl bg-[#12141d] border border-white/10 p-3">
                  <div className="text-[10px] text-zinc-400 font-sans uppercase">
                    Liq / ADL Events
                  </div>
                  <div className="text-xs font-semibold text-white mt-1">
                    {insuranceFund.liquidationCount} liqs · {insuranceFund.adlTriggerCount} ADLs
                  </div>
                </div>
                <div className="rounded-xl bg-[#12141d] border border-white/10 p-3">
                  <div className="text-[10px] text-zinc-400 font-sans uppercase">
                    Backstop Vault Pos
                  </div>
                  <div className="text-xs font-semibold text-white mt-1">
                    {insuranceFund.vaultPositionCount} active
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Balances Tab */}
        {activeTab === 'balances' && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-zinc-400 text-xs">Margin &amp; Collateral Breakdown</span>
              <button
                type="button"
                onClick={onOpenDeposit}
                className="bg-white text-black hover:bg-zinc-200 px-3 py-1 rounded text-[11px] font-semibold transition-all cursor-pointer"
              >
                + Deposit Funds
              </button>
            </div>
            {balances.length === 0 ? (
              <p className="py-8 text-center text-zinc-500">No balances are available.</p>
            ) : (
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="text-zinc-500 uppercase font-sans text-[10px] border-b border-white/5">
                    <th className="py-1.5">Asset</th>
                    <th>Total Balance</th>
                    <th>Available Margin</th>
                    <th>Locked in Orders/Positions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {balances.map((b) => (
                    <tr key={b.currency} className="hover:bg-white/[0.02]">
                      <td className="py-2 font-bold text-white font-sans">{b.currency}</td>
                      <td>
                        ${b.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="text-emerald-400 font-semibold">
                        ${b.available.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="text-zinc-400">
                        ${b.locked.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Session Trades Tab */}
        {activeTab === 'history' && (
          <div>
            {recentTrades.length === 0 ? (
              <div className="text-zinc-400 text-center py-6 space-y-1">
                <p>No live market trades observed in this session yet.</p>
                <p className="text-[11px] text-zinc-500">
                  Live fills stream via WebSocket; historical fill queries are not exposed on the backend yet.
                </p>
              </div>
            ) : (
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="text-zinc-500 uppercase font-sans text-[10px] border-b border-white/5">
                    <th className="py-1.5">Time</th>
                    <th>Symbol</th>
                    <th>Side</th>
                    <th>Price</th>
                    <th>Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {recentTrades.map((t) => (
                    <tr key={t.id} className="hover:bg-white/[0.02]">
                      <td className="py-1.5 text-zinc-400">{t.time}</td>
                      <td className="text-white font-sans font-semibold">{t.symbol || '—'}</td>
                      <td
                        className={`uppercase font-bold ${
                          t.side === 'buy' ? 'text-trade-green' : 'text-trade-red'
                        }`}
                      >
                        {t.side}
                      </td>
                      <td>${formatPrice(t.price)}</td>
                      <td>{formatSize(t.size)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
