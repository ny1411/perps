import React from 'react';
import { X } from 'lucide-react';
import { AdminConsole } from './AdminConsole';

interface AdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  onMarketMutated?: () => void;
}

export const AdminModal: React.FC<AdminModalProps> = ({
  isOpen,
  onClose,
  onMarketMutated,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md select-none"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Admin & Engine Console"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl bg-[#141620] border border-white/10 rounded-2xl p-6 shadow-2xl text-white font-sans max-h-[90vh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close admin dialog"
          className="absolute top-4 right-4 text-zinc-400 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <AdminConsole onMarketMutated={onMarketMutated} compact />
      </div>
    </div>
  );
};
