import React from 'react';
import { X } from 'lucide-react';
import { AdminConsole } from './AdminConsole';
import { Button } from './ui/button';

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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md "
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Market control"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl bg-[#171717] border border-white/10 rounded-2xl p-6 shadow-2xl text-white font-sans max-h-[90vh] overflow-y-auto"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Close admin dialog"
          className="absolute top-4 right-4"
        >
          <X className="w-5 h-5" />
        </Button>

        <AdminConsole onMarketMutated={onMarketMutated} compact />
      </div>
    </div>
  );
};
