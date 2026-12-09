import React from 'react';
import {
  BarChart2,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Home,
  Shield,
  ShieldCheck,
  User,
} from 'lucide-react';
import { motion } from 'framer-motion';

interface BackpackSidebarProps {
  currentTab: string;
  onSelectTab: (tab: 'dashboard' | 'markets' | 'risk') => void;
  onNavigateToTrade: () => void;
  onNavigateToProfile: () => void;
  onOpenAdmin: () => void;
  isAdmin?: boolean;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

export const BackpackSidebar: React.FC<BackpackSidebarProps> = ({
  currentTab,
  onSelectTab,
  onNavigateToTrade,
  onNavigateToProfile,
  onOpenAdmin,
  isAdmin = false,
  isCollapsed,
  onToggleCollapse,
}) => {
  return (
    <motion.aside
      animate={{ width: isCollapsed ? 68 : 220 }}
      transition={{ duration: 0.2, ease: 'easeInOut' }}
      className="h-screen sticky top-0 bg-[#000000] border-r border-white/10 flex flex-col justify-between select-none z-30 flex-shrink-0"
    >
      <div className="flex flex-col py-3 px-2 overflow-y-auto overflow-x-hidden">
        {/* Brand */}
        <button
          type="button"
          onClick={() => onSelectTab('dashboard')}
          className={`flex items-center gap-2.5 px-3 py-2.5 mb-3 cursor-pointer rounded-xl hover:bg-white/5 transition-colors ${
            isCollapsed ? 'justify-center' : ''
          }`}
        >
          <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center p-1 flex-shrink-0 shadow-sm">
            <img src="/assets/logo.webp" alt="Logo" className="w-6 h-6 object-contain" />
          </div>

          {!isCollapsed && (
            <div className="text-left">
              <div className="font-bold text-sm tracking-tight text-white leading-none">
                INTELLIGENCE
              </div>
              <div className="text-[10px] text-[#8e8e8e] font-mono tracking-wider mt-0.5">
                PERP DEX
              </div>
            </div>
          )}
        </button>

        {/* Nav Items */}
        <nav className="flex flex-col gap-1 text-sm font-medium">
          <button
            type="button"
            onClick={() => onSelectTab('dashboard')}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-all cursor-pointer ${
              currentTab === 'dashboard'
                ? 'bg-[#28282a] text-white font-semibold'
                : 'text-[#8e8e8e] hover:text-white hover:bg-white/5'
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
            title="Dashboard"
          >
            <Home className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>Overview</span>}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('markets')}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-all cursor-pointer ${
              currentTab === 'markets'
                ? 'bg-[#28282a] text-white font-semibold'
                : 'text-[#8e8e8e] hover:text-white hover:bg-white/5'
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
            title="Markets"
          >
            <BarChart2 className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>Markets</span>}
          </button>

          <button
            type="button"
            onClick={onNavigateToTrade}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl text-[#8e8e8e] hover:text-white hover:bg-white/5 transition-all cursor-pointer ${
              isCollapsed ? 'justify-center px-0' : ''
            }`}
            title="Trading Terminal"
          >
            <CandlestickChart className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>Trade Terminal</span>}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('risk')}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-all cursor-pointer ${
              currentTab === 'risk'
                ? 'bg-[#28282a] text-white font-semibold'
                : 'text-[#8e8e8e] hover:text-white hover:bg-white/5'
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
            title="Risk, Insurance Fund & Liquidations"
          >
            <Shield className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>Risk &amp; Insurance</span>}
          </button>

          <button
            type="button"
            onClick={onNavigateToProfile}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl text-[#8e8e8e] hover:text-white hover:bg-white/5 transition-all cursor-pointer ${
              isCollapsed ? 'justify-center px-0' : ''
            }`}
            title="Profile & Collateral"
          >
            <User className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>Profile &amp; Collateral</span>}
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className={`flex items-center gap-3 px-3 py-2 rounded-xl text-[#8e8e8e] hover:text-white hover:bg-white/5 transition-all cursor-pointer ${
                isCollapsed ? 'justify-center px-0' : ''
              }`}
              title="Market Control"
            >
              <ShieldCheck className="w-4 h-4 flex-shrink-0" />
              {!isCollapsed && <span>Market Control</span>}
            </button>
          )}
        </nav>
      </div>

      {/* Bottom Collapse Toggle */}
      <div className="p-2 border-t border-white/10 flex flex-col gap-1 text-xs text-[#8e8e8e]">
        <button
          type="button"
          onClick={onToggleCollapse}
          className={`flex items-center gap-2 px-3 py-2 rounded-xl hover:text-white hover:bg-white/5 transition-colors cursor-pointer ${
            isCollapsed ? 'justify-center px-0' : ''
          }`}
          title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {isCollapsed ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <>
              <ChevronLeft className="w-4 h-4" />
              <span>Collapse</span>
            </>
          )}
        </button>
      </div>
    </motion.aside>
  );
};
