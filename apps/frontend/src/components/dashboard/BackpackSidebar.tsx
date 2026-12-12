import React from "react";
import {
  Home,
  CandlestickChart,
  ChartNoAxesCombined,
  Shield,
  User,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  ArrowUpRight,
} from "lucide-react";
interface BackpackSidebarProps {
  currentTab: string;
  onSelectTab: (tab: "dashboard" | "markets" | "risk") => void;
  onNavigateToTrade: () => void;
  onNavigateToProfile: () => void;
  onOpenAdmin: () => void;
  isAdmin?: boolean;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}
export const BackpackSidebar: React.FC<BackpackSidebarProps> = (p) => {
  const items = [
    {
      id: "dashboard",
      name: "Overview",
      Icon: Home,
      action: () => p.onSelectTab("dashboard"),
    },
    {
      id: "markets",
      name: "Markets",
      Icon: ChartNoAxesCombined,
      action: () => p.onSelectTab("markets"),
    },
    {
      id: "trade",
      name: "Trade",
      Icon: CandlestickChart,
      action: p.onNavigateToTrade,
    },
    {
      id: "risk",
      name: "Risk overview",
      Icon: Shield,
      action: () => p.onSelectTab("risk"),
    },
    {
      id: "profile",
      name: "Portfolio",
      Icon: User,
      action: p.onNavigateToProfile,
    },
  ];
  return (
    <aside className={`exchange-sidebar ${p.isCollapsed ? "collapsed" : ""}`}>
      <button
        className="sidebar-brand"
        onClick={() => p.onSelectTab("dashboard")}
        aria-label="Intelligence home"
      >
        <span className="dashboard-logo"><img src="/assets/logo.webp" alt=""/></span>
        {!p.isCollapsed && (
          <span>
            intelligence<span className="brand-dot">.</span>
          </span>
        )}
      </button>
      <div className="sidebar-label">WORKSPACE</div>
      <nav className="side-dock">
        {items.map(({ id, name, Icon, action }) => (
          <button
            key={id}
            title={name}
            className={p.currentTab === id ? "active" : ""}
            onClick={action}
          >
            <Icon size={19} />
            {!p.isCollapsed && <span>{name}</span>}
            {p.currentTab === id && !p.isCollapsed && <i />}
          </button>
        ))}
        {p.isAdmin && (
          <button onClick={p.onOpenAdmin} title="Administration">
            <ShieldCheck size={19} />
            {!p.isCollapsed && "Administration"}
          </button>
        )}
      </nav>
      <div className="sidebar-bottom">
        {!p.isCollapsed && (
          <div className="sidebar-note">
            <span className="green">&#9679;</span> Your next move.
            <br />
            <strong>Make it count.</strong>
            <ArrowUpRight size={18} />
          </div>
        )}
        <button
          className="collapse-button"
          onClick={p.onToggleCollapse}
          aria-label={p.isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {p.isCollapsed ? (
            <PanelLeftOpen size={18} />
          ) : (
            <>
              <PanelLeftClose size={18} />
              <span>Collapse sidebar</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
};
