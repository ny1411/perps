import * as React from 'react';
import { cn } from '../../lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'secondary' | 'outline' | 'success' | 'destructive' | 'purple';
}

function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  const variantStyles = {
    default: 'bg-[#28282a] text-white border-transparent',
    secondary: 'bg-white/10 text-white/90 border-transparent',
    outline: 'border border-white/20 text-white',
    success: 'bg-[#00c087]/15 text-[#00c087] border-[#00c087]/20',
    destructive: 'bg-[#f6465d]/15 text-[#f6465d] border-[#f6465d]/20',
    purple: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20',
  };

  return (
    <div
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
        variantStyles[variant],
        className
      )}
      {...props}
    />
  );
}

export { Badge };
