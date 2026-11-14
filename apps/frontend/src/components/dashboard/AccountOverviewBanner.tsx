import React from 'react';
import { Wallet, ShieldCheck, ArrowUpRight, Plus, RefreshCw } from 'lucide-react';

interface AccountOverviewBannerProps {
  balance: number;
  availableMargin: number;
  unrealizedPnl: number;
  onOpenDeposit: () => void;
  onOpenAdmin: () => void;
  onRefresh?: () => void;
}

export const AccountOverviewBanner: React.FC<AccountOverviewBannerProps> = ({
  balance,
  availableMargin,
  unrealizedPnl,
  onOpenDeposit,
  onOpenAdmin,
  onRefresh,
}) => {
  const isPnlPositive = unrealizedPnl >= 0;

  return (
    <div className="rounded-2xl bg-gradient-to-r from-[#16171d] via-[#121318] to-[#16171d] border border-white/10 p-4 sm:p-5 shadow-lg select-none">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Left: Account Metrics */}
        <div className="flex flex-wrap items-center gap-6 sm:gap-10">
          {/* Equity */}
          <div className="flex flex-col">
            <span className="text-[11px] text-[#8e8e8e] font-medium uppercase tracking-wider">
              Total Equity
            </span>
            <span className="text-lg sm:text-xl font-bold text-white tabular-nums tracking-tight mt-0.5">
              ${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
              <span className="text-xs text-[#8e8e8e] font-normal">USDC</span>
            </span>
          </div>

          {/* Available Margin */}
          <div className="flex flex-col">
            <span className="text-[11px] text-[#8e8e8e] font-medium uppercase tracking-wider">
              Available Margin
            </span>
            <span className="text-lg sm:text-xl font-bold text-white tabular-nums tracking-tight mt-0.5">
              ${availableMargin.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
              <span className="text-xs text-[#8e8e8e] font-normal">USDC</span>
            </span>
          </div>

          {/* Unrealized PnL */}
          <div className="flex flex-col">
            <span className="text-[11px] text-[#8e8e8e] font-medium uppercase tracking-wider">
              Unrealized PnL
            </span>
            <span
              className={`text-lg sm:text-xl font-bold tabular-nums tracking-tight mt-0.5 flex items-center gap-1 ${
                isPnlPositive ? 'text-[#00c087]' : 'text-[#f6465d]'
              }`}
            >
              {isPnlPositive ? `+$${unrealizedPnl.toFixed(2)}` : `-$${Math.abs(unrealizedPnl).toFixed(2)}`}
              <span className="text-xs font-normal opacity-80">USDC</span>
            </span>
          </div>
        </div>

        {/* Right: Quick Action Buttons */}
        <div className="flex items-center gap-2">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="h-8 w-8 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 text-[#8e8e8e] hover:text-white flex items-center justify-center transition-colors"
              title="Refresh balances"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenDeposit}
            className="h-8 px-3.5 rounded-full bg-[#00c087]/15 text-[#00c087] hover:bg-[#00c087]/25 border border-[#00c087]/30 text-xs font-semibold flex items-center gap-1.5 transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Deposit Collateral</span>
          </button>

          <button
            type="button"
            onClick={onOpenAdmin}
            className="h-8 px-3.5 rounded-full bg-white/10 text-white hover:bg-white/15 border border-white/15 text-xs font-medium flex items-center gap-1.5 transition-all"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Market Control</span>
          </button>
        </div>
      </div>
    </div>
  );
};
