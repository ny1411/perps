import React, { useState } from 'react';
import {
  Home,
  CandlestickChart,
  Coins,
  Shield,
  Layers,
  MoreHorizontal,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  TrendingUp,
  BarChart2,
  Calendar,
  Eye,
  SlidersHorizontal,
  Percent,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface BackpackSidebarProps {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  onNavigateToTrade: (symbol?: string) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

export const BackpackSidebar: React.FC<BackpackSidebarProps> = ({
  currentTab,
  onSelectTab,
  onNavigateToTrade,
  isCollapsed,
  onToggleCollapse,
}) => {
  const [tradeExpanded, setTradeExpanded] = useState(true);
  const [toolsExpanded, setToolsExpanded] = useState(false);

  return (
    <motion.aside
      animate={{ width: isCollapsed ? 68 : 220 }}
      transition={{ duration: 0.2, ease: 'easeInOut' }}
      className="h-screen sticky top-0 bg-[#000000] border-r border-white/10 flex flex-col justify-between select-none z-30 flex-shrink-0"
    >
      {/* Top: Logo & Main Navigation */}
      <div className="flex flex-col py-3 px-2 overflow-y-auto overflow-x-hidden">
        {/* Brand / Logo */}
        <div
          onClick={() => onSelectTab('dashboard')}
          className={`flex items-center gap-2.5 px-3 py-2.5 mb-3 cursor-pointer rounded-xl hover:bg-white/5 transition-colors ${
            isCollapsed ? 'justify-center' : ''
          }`}
        >
          {/* Custom Backpack SVG Icon */}
          <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-rose-600 to-red-500 flex items-center justify-center flex-shrink-0 shadow-lg shadow-red-500/20">
            <svg
              className="w-5 h-5 text-white"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
              <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
              <path d="M8 21v-5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v5" />
              <path d="M8 10h8" />
            </svg>
          </div>

          {!isCollapsed && (
            <motion.span
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="font-bold text-lg tracking-tight text-white"
            >
              Backpack
            </motion.span>
          )}
        </div>

        {/* Nav Items */}
        <nav className="flex flex-col gap-1 text-sm font-medium">
          {/* Home */}
          <button
            type="button"
            onClick={() => onSelectTab('dashboard')}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-all ${
              currentTab === 'dashboard'
                ? 'bg-[#28282a] text-white font-semibold'
                : 'text-[#8e8e8e] hover:text-white hover:bg-white/5'
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
            title="Home"
          >
            <Home className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>Home</span>}
          </button>

          {/* Trade (with accordion) */}
          <div className="flex flex-col">
            <button
              type="button"
              onClick={() => {
                if (isCollapsed) {
                  onNavigateToTrade();
                } else {
                  setTradeExpanded(!tradeExpanded);
                }
              }}
              className={`flex items-center justify-between px-3 py-2 rounded-xl text-[#8e8e8e] hover:text-white hover:bg-white/5 transition-all ${
                isCollapsed ? 'justify-center px-0' : ''
              }`}
              title="Trade"
            >
              <div className="flex items-center gap-3">
                <CandlestickChart className="w-4 h-4 flex-shrink-0 text-white/90" />
                {!isCollapsed && <span className="text-white">Trade</span>}
              </div>
            </button>

            {/* Trade Submenu */}
            {!isCollapsed && tradeExpanded && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="pl-7 pr-2 py-1 flex flex-col gap-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onNavigateToTrade('SOL-PERP')}
                  className="text-left py-1 text-[#8e8e8e] hover:text-white transition-colors"
                >
                  Spot
                </button>
                <div className="text-left py-1 text-white font-medium">Futures</div>
                <div className="pl-3 flex flex-col gap-1 border-l border-white/10 my-0.5">
                  <button
                    type="button"
                    onClick={() => onSelectTab('markets')}
                    className="text-left py-0.5 text-[#8e8e8e] hover:text-white transition-colors"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateToTrade('SOL-PERP')}
                    className="text-left py-0.5 text-[#8e8e8e] hover:text-white transition-colors"
                  >
                    Crypto
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateToTrade('SPY')}
                    className="text-left py-0.5 text-[#8e8e8e] hover:text-white transition-colors"
                  >
                    TradFi
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateToTrade('NVDA')}
                    className="text-left py-0.5 text-[#8e8e8e] hover:text-white transition-colors"
                  >
                    Stocks
                  </button>
                </div>
              </motion.div>
            )}
          </div>

          {/* Markets tab */}
          <button
            type="button"
            onClick={() => onSelectTab('markets')}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-all ${
              currentTab === 'markets'
                ? 'bg-[#28282a] text-white font-semibold'
                : 'text-[#8e8e8e] hover:text-white hover:bg-white/5'
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
            title="Markets Screener"
          >
            <BarChart2 className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>Markets</span>}
          </button>

          {/* Lend */}
          <button
            type="button"
            onClick={() => onSelectTab('lend')}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl text-[#8e8e8e] hover:text-white hover:bg-white/5 transition-all ${
              currentTab === 'lend' ? 'bg-[#28282a] text-white' : ''
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
            title="Lend"
          >
            <Coins className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>Lend</span>}
          </button>

          {/* BP */}
          <button
            type="button"
            onClick={() => onSelectTab('bp')}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl text-[#8e8e8e] hover:text-white hover:bg-white/5 transition-all ${
              currentTab === 'bp' ? 'bg-[#28282a] text-white' : ''
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
            title="BP"
          >
            <Shield className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>BP</span>}
          </button>

          {/* Tools */}
          <div className="flex flex-col">
            <button
              type="button"
              onClick={() => {
                if (isCollapsed) {
                  onSelectTab('markets');
                } else {
                  setToolsExpanded(!toolsExpanded);
                }
              }}
              className={`flex items-center justify-between px-3 py-2 rounded-xl text-[#8e8e8e] hover:text-white hover:bg-white/5 transition-all ${
                isCollapsed ? 'justify-center px-0' : ''
              }`}
              title="Tools"
            >
              <div className="flex items-center gap-3">
                <Layers className="w-4 h-4 flex-shrink-0" />
                {!isCollapsed && <span>Tools</span>}
              </div>
            </button>

            {!isCollapsed && toolsExpanded && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="pl-7 pr-2 py-1 flex flex-col gap-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onSelectTab('markets')}
                  className="text-left py-1 text-[#8e8e8e] hover:text-white transition-colors"
                >
                  Watchlists
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab('markets')}
                  className="text-left py-1 text-[#8e8e8e] hover:text-white transition-colors"
                >
                  Screener
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab('dashboard')}
                  className="text-left py-1 text-[#8e8e8e] hover:text-white transition-colors"
                >
                  Graphs
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab('dashboard')}
                  className="text-left py-1 text-[#8e8e8e] hover:text-white transition-colors"
                >
                  Calendar
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab('dashboard')}
                  className="text-left py-1 text-[#8e8e8e] hover:text-white transition-colors"
                >
                  Rates
                </button>
              </motion.div>
            )}
          </div>

          {/* More */}
          <button
            type="button"
            className={`flex items-center gap-3 px-3 py-2 rounded-xl text-[#8e8e8e] hover:text-white hover:bg-white/5 transition-all ${
              isCollapsed ? 'justify-center px-0' : ''
            }`}
            title="More"
          >
            <MoreHorizontal className="w-4 h-4 flex-shrink-0" />
            {!isCollapsed && <span>More</span>}
          </button>
        </nav>
      </div>

      {/* Bottom: Collapse toggle & Support */}
      <div className="p-2 border-t border-white/10 flex flex-col gap-1 text-xs text-[#8e8e8e]">
        <button
          type="button"
          onClick={onToggleCollapse}
          className={`flex items-center gap-2 px-3 py-2 rounded-xl hover:text-white hover:bg-white/5 transition-colors ${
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

        <button
          type="button"
          onClick={() => window.open('https://support.backpack.exchange', '_blank')}
          className={`flex items-center gap-2 px-3 py-2 rounded-xl hover:text-white hover:bg-white/5 transition-colors ${
            isCollapsed ? 'justify-center px-0' : ''
          }`}
          title="Support"
        >
          <HelpCircle className="w-4 h-4" />
          {!isCollapsed && <span>Support</span>}
        </button>
      </div>
    </motion.aside>
  );
};
