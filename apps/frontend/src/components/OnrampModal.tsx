import { AnimatedInput } from "./ui/interactions";
import { PendingLabel } from './ui/interactions';
import React, { useState } from 'react';
import { useOnrampMutation } from '../hooks/useExchangeQueries';
import { X, Wallet, CheckCircle2, AlertCircle, ArrowRight, Coins } from 'lucide-react';

interface OnrampModalProps {
  isOpen: boolean;
  token: string | null;
  onClose: () => void;
  onDepositSuccess: (newAmount: number) => void;
  onOpenAuth: () => void;
}

export const OnrampModal: React.FC<OnrampModalProps> = ({
  isOpen,
  token,
  onClose,
  onDepositSuccess,
  onOpenAuth,
}) => {
  const [amount, setAmount] = useState('1000');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const onrampMutation = useOnrampMutation(token);
  const loading = onrampMutation.isPending;

  if (!isOpen) return null;

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (!token) {
      onOpenAuth();
      return;
    }

    const num = parseFloat(amount);
    if (!Number.isFinite(num) || num < 10) {
      setError('Enter a deposit amount of at least 10 USDC');
      return;
    }

    try {
      await onrampMutation.mutateAsync({
        amount,
        onPending: () => setError('Operation is pending'),
      });
      setError(null);
      setSuccess(true);
      onDepositSuccess(num);
      setTimeout(() => {
        onClose();
        setSuccess(false);
      }, 1200);
    } catch (err: any) {
      setError(err?.message || 'Deposit failed');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md ">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="deposit-title"
        className="modal-shell relative w-full max-w-sm bg-[#171717] border border-white/10 rounded-2xl p-6 shadow-2xl text-white font-sans"
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close deposit dialog"
          className="absolute top-4 right-4 text-zinc-400 hover:text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-white">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <h3 id="deposit-title" className="text-base font-bold">Deposit Collateral</h3>
            <p className="text-xs text-zinc-400">Request a USDC balance top-up.</p>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-4 p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div role="status" className="mb-4 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>Deposit successful! Funds available for trading.</span>
          </div>
        )}

        <form onSubmit={handleDeposit} className="flex flex-col gap-4">
          <div>
            <label className="block text-[11px] font-medium text-zinc-400 mb-1.5 uppercase font-mono">
              Deposit Asset
            </label>
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#1b1b1b] p-3 text-xs text-white">
              <Coins className="w-4 h-4" />
              USDC
            </div>
          </div>

          {/* Amount Input */}
          <div>
            <div className="flex justify-between items-center text-[11px] font-medium text-zinc-400 mb-1 uppercase font-mono">
              <label htmlFor="deposit-amount">Deposit Amount</label>
              <span>Min: $10</span>
            </div>
            <div className="relative">
              <AnimatedInput autoScale
                type="number"
                step="1"
                min="10"
                required
                id="deposit-amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full bg-[#1b1b1b] border border-white/10 focus:border-white/30 rounded-xl px-3 py-2.5 text-sm text-white font-mono outline-none"
              />
              <span className="absolute right-3 top-3 text-zinc-400 font-mono text-xs font-bold">
                USDC
              </span>
            </div>

            {/* Quick Amount Pills */}
            <div className="grid grid-cols-4 gap-1.5 mt-2">
              {['250', '500', '1000', '5000'].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setAmount(val)}
                  className="py-1 rounded bg-[#1b1b1b] hover:bg-white/10 border border-white/5 text-[10px] font-mono text-zinc-300 transition-colors"
                >
                  ${val}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[#1b1b1b] p-3 rounded-xl border border-white/5 text-[11px] font-mono text-zinc-400 flex flex-col gap-1">
            <div className="flex justify-between">
              <span>Network fee</span>
              <span className="text-white">Shown by the funding service</span>
            </div>
            <div className="flex justify-between">
              <span>Processing time</span>
              <span className="text-white">May vary</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl font-bold text-xs bg-white text-black hover:bg-zinc-200 transition-all flex items-center justify-center gap-2 shadow-lg"
          >
            {loading ? (
              <PendingLabel>Processing deposit</PendingLabel>
            ) : (
              <>
                <span>Deposit ${amount} USDC</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
