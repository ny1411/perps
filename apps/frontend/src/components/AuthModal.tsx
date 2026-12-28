import { AnimatedInput } from "./ui/interactions";
import { PendingLabel } from './ui/interactions';
import React, { useState, useEffect } from 'react';
import { apiSignIn, apiSignUp, decodeJwt } from '../services/api';
import { X, Lock, Mail, User, AlertCircle, CheckCircle, ShieldCheck } from 'lucide-react';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (token: string, username: string, userId?: string) => void;
  notice?: string | null;
  initialMode?: 'signin' | 'signup';
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onAuthSuccess,
  notice,
  initialMode = 'signin',
}) => {
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setSuccessMsg(null);
    }
  }, [isOpen, mode]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      if (mode === 'signup') {
        if (password.length < 8) {
          throw new Error('Password must be at least 8 characters');
        }
        await apiSignUp(username.trim(), email.trim(), password);
        setSuccessMsg('Account created successfully! Logging you in...');
        
        // Auto sign-in after signup using POST /auth/signin
        const loginRes = await apiSignIn(username.trim(), password);
        const token = loginRes.token;
        const decoded = decodeJwt(token);
        const userId = decoded?.userId;

        localStorage.setItem('perps_token', token);
        localStorage.setItem('perps_username', username.trim());
        if (userId) localStorage.setItem('perps_userId', userId);
        window.dispatchEvent(new Event('perps:auth-changed'));

        onAuthSuccess(token, username.trim(), userId);
        onClose();
      } else {
        const res = await apiSignIn(username.trim(), password);
        const token = res.token;
        const decoded = decodeJwt(token);
        const userId = decoded?.userId;

        localStorage.setItem('perps_token', token);
        localStorage.setItem('perps_username', username.trim());
        if (userId) localStorage.setItem('perps_userId', userId);
        window.dispatchEvent(new Event('perps:auth-changed'));

        onAuthSuccess(token, username.trim(), userId);
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || 'Authentication error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md  font-sans">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        className="modal-shell relative w-full max-w-sm bg-[#171717] border border-white/10 rounded-2xl p-6 shadow-2xl text-white"
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign-in dialog"
          className="absolute top-4 right-4 text-zinc-400 hover:text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Brand Header */}
        <div className="flex flex-col items-center mb-5 text-center">
          <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center p-1.5 mb-3 shadow-md">
            <img src="/assets/logo.webp" alt="Logo" className="w-9 h-9 object-contain" />
          </div>
          <h2 id="auth-title" className="text-lg font-bold">
            {mode === 'signin' ? 'Sign In to Access Terminal' : 'Create Trader Account'}
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Authentication is required to access perpetuals trading
          </p>
        </div>

        {/* Notice Message (e.g. redirected from #trade) */}
        {notice && !error && !successMsg && (
          <div className="mb-4 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 flex-shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {/* Tab Toggle */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#1b1b1b] rounded-lg mb-4 border border-white/5 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setError(null);
            }}
            className={`py-1.5 rounded-md font-semibold transition-all ${
              mode === 'signin' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`py-1.5 rounded-md font-semibold transition-all ${
              mode === 'signup' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Register
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-4 p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div role="status" className="mb-4 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs flex items-center gap-2">
            <CheckCircle className="w-4 h-4 flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div>
            <label htmlFor="auth-username" className="block text-[11px] font-medium text-zinc-400 mb-1">
              Username
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
              <AnimatedInput
                type="text"
                id="auth-username"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="trader"
                className="w-full bg-[#1b1b1b] border border-white/10 focus:border-white/30 rounded-lg pl-9 pr-3 py-2 text-xs text-white outline-none font-sans"
              />
            </div>
          </div>

          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-email" className="block text-[11px] font-medium text-zinc-400 mb-1">
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
                <AnimatedInput
                  type="email"
                  id="auth-email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="trader@example.com"
                  className="w-full bg-[#1b1b1b] border border-white/10 focus:border-white/30 rounded-lg pl-9 pr-3 py-2 text-xs text-white outline-none font-sans"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="auth-password" className="block text-[11px] font-medium text-zinc-400 mb-1">
              Password {mode === 'signup' && '(min 8 chars)'}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
              <AnimatedInput
                type="password"
                id="auth-password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-[#1b1b1b] border border-white/10 focus:border-white/30 rounded-lg pl-9 pr-3 py-2 text-xs text-white outline-none font-sans"
              />
            </div>
          </div>



          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 mt-2 rounded-lg font-bold text-xs bg-white text-black hover:bg-zinc-200 transition-all shadow-md flex items-center justify-center gap-2"
          >
            {loading ? (
              <PendingLabel>Authenticating</PendingLabel>
            ) : mode === 'signin' ? (
              'Sign In'
            ) : (
              'Create Account & Enter Terminal'
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
