'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from './ui';

export interface SidebarItem {
  key: string;
  label: string;
  href: string;
  icon: string;
  active?: boolean;
}

export interface SidebarAction {
  key: string;
  label: string;
  icon: string;
  onClick: () => void;
}

export interface SidebarView {
  items: SidebarItem[];
  footer?: SidebarItem;
  footerItems?: SidebarItem[];
  footerAction?: SidebarAction;
  caption?: string;
  brand?: string;
  subtitle?: string;
}

const STORAGE_KEY = 'dukaanhub-monitor-sidebar-collapsed';

export default function DashboardSidebar({
  view,
  root,
  secondary,
  storageKey = STORAGE_KEY,
  mobileOpen = false,
  isMobile = false,
  onMobileClose,
  onItemClick,
  onBack,
}: {
  view: 'root' | 'secondary';
  root: SidebarView;
  secondary?: SidebarView;
  storageKey?: string;
  mobileOpen?: boolean;
  isMobile?: boolean;
  onMobileClose?: () => void;
  onItemClick?: (item: SidebarItem) => void;
  onBack?: () => void;
}) {
  const [collapsed, setCollapsed] = useState(true);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 560px)').matches;
    if (!mobile) {
      const stored = window.localStorage.getItem(storageKey);
      if (stored !== null) setCollapsed(stored === 'true');
    }
    const timer = setTimeout(() => setHydrated(true), 300);
    return () => clearTimeout(timer);
  }, [storageKey]);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    window.localStorage.setItem(storageKey, String(next));
  };

  const showSecondary = view === 'secondary' && secondary !== undefined;
  const current = showSecondary ? secondary : root;
  const isRail = collapsed;

  const renderLink = (item: SidebarItem) => (
    <Link
      key={item.key}
      className={`sidebar-link ${item.active ? 'active' : ''}`}
      href={item.href}
      title={isRail ? item.label : undefined}
      aria-current={item.active ? 'page' : undefined}
      onClick={() => {
        onItemClick?.(item);
        if (isMobile) onMobileClose?.();
      }}
    >
      <Icon name={item.icon} size={18} />
      <span className="sidebar-label">{item.label}</span>
    </Link>
  );

  return (
    <aside
      className={`sidebar ${isRail ? 'collapsed' : ''} ${isMobile ? 'mobile' : ''} ${isMobile && mobileOpen ? 'mobile-open' : ''} ${!hydrated ? 'sidebar-no-transition' : ''}`}
      aria-label="Dashboard navigation"
    >
      <div className="sidebar-head">
        <span className="sidebar-mark">
          <Icon name="activity" size={22} />
        </span>
        <div className="sidebar-brand">
          <span className="sidebar-brand-label">{root.brand}</span>
          <strong>{root.subtitle}</strong>
        </div>
      </div>

      <button
        type="button"
        className="sidebar-toggle"
        onClick={toggle}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!collapsed}
      >
        <Icon name="chevron" size={18} />
        <span className="sidebar-toggle-text">Collapse</span>
      </button>

      {showSecondary ? (
        <button
          type="button"
          className="sidebar-back"
          onClick={onBack}
          aria-label="Back to dashboard navigation"
          title={isRail ? 'Back to dashboard' : undefined}
        >
          <Icon name="chevron" size={18} />
          <span className="sidebar-back-text">Back to dashboard</span>
        </button>
      ) : null}

      <nav className="sidebar-nav">
        <div className="sidebar-divider" />
        <span className="sidebar-caption">{current.caption}</span>
        {current.items.map(renderLink)}
      </nav>

      {(current.footer || current.footerItems?.length || current.footerAction) ? (
        <div className="sidebar-foot">
          {current.footer ? renderLink(current.footer) : null}
          {current.footerItems?.map(renderLink)}
          {current.footerAction ? (
            <button
              type="button"
              className="sidebar-link sidebar-action"
              onClick={current.footerAction.onClick}
              title={isRail ? current.footerAction.label : undefined}
            >
              <Icon name={current.footerAction.icon} size={18} />
              <span className="sidebar-label">{current.footerAction.label}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
