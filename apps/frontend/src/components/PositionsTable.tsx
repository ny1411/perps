import React, { useState } from 'react';
import { Position, OpenOrder, UserBalance } from '../types/exchange';
import { apiCancelOrder } from '../services/api';
import { XCircle, Layers, CheckCircle } from 'lucide-react';

interface PositionsTableProps {
  positions: Position[];
  openOrders: OpenOrder[];
  balances: UserBalance[];
  token: string | null;
  onCancelOrder: (orderId: string) => void;
  onOpenDeposit: () => void;
}

export const PositionsTable: React.FC<PositionsTableProps> = ({
  positions,
  openOrders,
  balances,
  token,
  onCancelOrder,
  onOpenDeposit,
}) => {
  const [activeTab, setActiveTab] = useState<'positions' | 'orders' | 'history' | 'balances'>('positions');
  const [actionError, setActionError] = useState<string | null>(null);

  const handleCancel = async (marketId: string, orderId: string) => {
    if (!token) {
      setActionError('Sign in again to cancel this order.');
      return;
    }
    setActionError(null);
    try {
      await apiCancelOrder(token, marketId, orderId);
      onCancelOrder(orderId);
    } catch (error: any) {
      setActionError(error?.message || 'Unable to cancel this order.');
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-[#0a0b0f] border-t border-white/10 select-none text-xs">
      {/* Tab Navigation */}
      <div className="flex items-center gap-1 px-3 border-b border-white/10 bg-[#0f1118] overflow-x-auto">
        <button
          onClick={() => setActiveTab('positions')}
          className={`py-2 px-3 border-b-2 font-medium transition-all flex items-center gap-1.5 ${
            activeTab === 'positions'
              ? 'border-white text-white font-semibold'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <span>Positions</span>
          <span className="bg-white/10 text-zinc-300 px-1.5 py-0.2 rounded-full text-[10px] font-mono">
            {positions.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('orders')}
          className={`py-2 px-3 border-b-2 font-medium transition-all flex items-center gap-1.5 ${
            activeTab === 'orders'
              ? 'border-white text-white font-semibold'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <span>Open Orders</span>
          <span className="bg-white/10 text-zinc-300 px-1.5 py-0.2 rounded-full text-[10px] font-mono">
            {openOrders.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('history')}
          className={`py-2 px-3 border-b-2 font-medium transition-all ${
            activeTab === 'history'
              ? 'border-white text-white font-semibold'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Trade History
        </button>

        <button
          onClick={() => setActiveTab('balances')}
          className={`py-2 px-3 border-b-2 font-medium transition-all ${
            activeTab === 'balances'
              ? 'border-white text-white font-semibold'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Balances & Collateral
        </button>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-2">
        {actionError && (
          <p role="alert" className="mb-2 rounded-lg border border-red-500/20 bg-red-500/10 p-2 text-red-300">
            {actionError}
          </p>
        )}
        {activeTab === 'positions' && (
          <div>
            {positions.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-zinc-500">
                <Layers className="w-8 h-8 mb-2 opacity-40" />
                <span>No open positions</span>
              </div>
            ) : (
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="text-zinc-500 uppercase font-sans text-[10px] border-b border-white/5 pb-1">
                    <th className="py-1">Market</th>
                    <th>Side</th>
                    <th>Size</th>
                    <th>Entry Price</th>
                    <th>Mark Price</th>
                    <th>Liq Price</th>
                    <th>Margin</th>
                    <th>Unrealized PnL</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {positions.map((pos) => {
                    const isLong = pos.side === 'long';
                    const isProfit = pos.pnl >= 0;
                    return (
                      <tr key={pos.id} className="hover:bg-white/[0.02]">
                        <td className="py-2 font-bold text-white font-sans">{pos.symbol}</td>
                        <td>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                              isLong
                                ? 'bg-emerald-500/10 text-trade-green'
                                : 'bg-red-500/10 text-trade-red'
                            }`}
                          >
                            {pos.side} {pos.leverage}x
                          </span>
                        </td>
                        <td>{pos.size.toFixed(2)}</td>
                        <td>${pos.entryPrice.toFixed(2)}</td>
                        <td>${pos.markPrice.toFixed(2)}</td>
                        <td className="text-amber-400">${pos.liquidationPrice.toFixed(2)}</td>
                        <td>${pos.margin.toFixed(2)}</td>
                        <td className={isProfit ? 'text-trade-green' : 'text-trade-red'}>
                          {isProfit ? '+' : ''}${pos.pnl.toFixed(2)} ({isProfit ? '+' : ''}
                          {pos.pnlPercent.toFixed(2)}%)
                        </td>
                        <td className="text-right">
                          <button
                            disabled
                            title="Position closing is not available yet"
                            className="bg-white/5 text-zinc-500 px-2.5 py-1 rounded text-[10px] cursor-not-allowed"
                          >
                            Close unavailable
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'orders' && (
          <div>
            {openOrders.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-zinc-500">
                <CheckCircle className="w-8 h-8 mb-2 opacity-40" />
                <span>No open orders</span>
              </div>
            ) : (
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="text-zinc-500 uppercase font-sans text-[10px] border-b border-white/5 pb-1">
                    <th className="py-1">Time</th>
                    <th>Market</th>
                    <th>Type</th>
                    <th>Side</th>
                    <th>Price</th>
                    <th>Amount</th>
                    <th>Filled</th>
                    <th>Status</th>
                    <th className="text-right">Cancel</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {openOrders.map((ord) => (
                    <tr key={ord.id} className="hover:bg-white/[0.02]">
                      <td className="py-2 text-zinc-400">{ord.timestamp}</td>
                      <td className="font-bold text-white font-sans">{ord.symbol}</td>
                      <td className="uppercase text-zinc-300">{ord.type}</td>
                      <td>
                        <span
                          className={`font-bold uppercase ${
                            ord.side === 'buy' ? 'text-trade-green' : 'text-trade-red'
                          }`}
                        >
                          {ord.side}
                        </span>
                      </td>
                      <td>${ord.price.toFixed(2)}</td>
                      <td>{ord.qty.toFixed(2)}</td>
                      <td>{ord.filledQty.toFixed(2)}</td>
                      <td>
                        <span className="bg-white/10 text-zinc-300 px-1.5 py-0.5 rounded text-[10px]">
                          {ord.status}
                        </span>
                      </td>
                      <td className="text-right">
                        <button
                          onClick={() => handleCancel(ord.marketId, ord.id)}
                          aria-label={`Cancel ${ord.symbol} order`}
                          className="text-zinc-400 hover:text-red-400 transition-colors p-1"
                          title="Cancel Order"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'history' && (
          <div className="text-zinc-400 text-center py-6">
            <p>Trade history is not available yet.</p>
          </div>
        )}

        {activeTab === 'balances' && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-zinc-400 text-xs">Margin & Collateral Breakdown</span>
              <button
                onClick={onOpenDeposit}
                className="bg-white text-black hover:bg-zinc-200 px-3 py-1 rounded text-[11px] font-semibold transition-all"
              >
                + Deposit Funds
              </button>
            </div>
            {balances.length === 0 ? (
              <p className="py-8 text-center text-zinc-500">No balances are available.</p>
            ) : (
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="text-zinc-500 uppercase font-sans text-[10px] border-b border-white/5 pb-1">
                    <th className="py-1">Asset</th>
                    <th>Total Balance</th>
                    <th>Available Margin</th>
                    <th>Locked in Orders/Positions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {balances.map((b) => (
                    <tr key={b.currency} className="hover:bg-white/[0.02]">
                      <td className="py-2 font-bold text-white font-sans">{b.currency}</td>
                      <td>${b.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                      <td className="text-emerald-400 font-semibold">
                        ${b.available.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="text-zinc-400">
                        ${b.locked.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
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
