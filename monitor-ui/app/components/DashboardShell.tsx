'use client';

import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import DashboardSidebar, { type SidebarItem, type SidebarView } from './DashboardSidebar';
import { Icon } from './ui';
import { clearSession, getAccessToken, monitorJson } from '../lib/monitor-auth';

/** Root dashboard nav - only Monitor and Automated Testing. */
const ROOT_VIEW: SidebarView = {
  items: [
    { key: 'monitor', label: 'Monitor', href: '/', icon: 'activity' },
    { key: 'users', label: 'Users', href: '/users/', icon: 'user' },
    {
      key: 'testing',
      label: 'Automated Testing',
      href: '/automated-testing/',
      icon: 'test',
    },
  ],
  caption: 'Dashboard',
  brand: 'DukaanHub',
  subtitle: 'Dashboard',
};

/** Secondary view shown inside the same sidebar on the Automated Testing screen. */
const AUTOMATED_VIEW: SidebarView = {
  items: [
    {
      key: 'testing',
      label: 'Automated Testing',
      href: '/automated-testing/',
      icon: 'test',
      active: true,
    },
  ],
  footer: { key: 'overview', label: 'Overview', href: '/', icon: 'activity' },
  caption: 'Testing workspace',
  brand: 'Automated',
  subtitle: 'Testing',
};

export default function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const current = pathname.replace(/^\/monitor/, '').replace(/\/+$/, '') || '/';
  const isAutomated = current === '/automated-testing' || current.startsWith('/automated-testing/');
  const isLogin = current === '/login';

  const [view, setView] = useState<'root' | 'secondary'>(isAutomated ? 'secondary' : 'root');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = getAccessToken();
    if (!token && !isLogin) { router.replace('/login/'); return; }
    if (token && isLogin) { router.replace('/'); return; }
    setReady(true);
  }, [isLogin, router, pathname]);

  useEffect(() => {
    setView(isAutomated ? 'secondary' : 'root');
  }, [isAutomated]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 560px)');
    const update = () => {
      setIsMobile(mq.matches);
      if (!mq.matches) setMobileOpen(false);
    };
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  async function logout() {
    try { await monitorJson('/monitor/auth/logout', { method: 'POST' }); } catch {}
    clearSession();
    router.replace('/login/');
  }

  const rootView: SidebarView = {
    ...ROOT_VIEW,
    items: ROOT_VIEW.items.map((item) => ({
      ...item,
      active:
        item.key === 'monitor'
          ? (current !== '/automated-testing' && current !== '/profile' && current !== '/users')
          : current === item.href.replace(/^\/monitor/, '').replace(/\/+$/, ''),
    })),
    footer: { key: 'profile', label: 'Profile', href: '/profile/', icon: 'user', active: current === '/profile' },
    footerAction: { key: 'logout', label: 'Logout', icon: 'logout', onClick: () => { void logout(); } },
  };

  const handleItemClick = (item: SidebarItem) => {
    if (item.key === 'testing') setView('secondary');
    if (isMobile) setMobileOpen(false);
  };

  if (isLogin) return <>{children}</>;
  if (!ready) return <div className="shell"><div className="skeleton" /></div>;

  return (
    <div className="dashboard-shell">
      {isMobile && mobileOpen ? (
        <button
          type="button"
          className="sidebar-scrim"
          aria-label="Close sidebar"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}
      <DashboardSidebar
        view={view}
        root={rootView}
        secondary={{
          ...AUTOMATED_VIEW,
          footerItems: [{ key: 'profile', label: 'Profile', href: '/profile/', icon: 'user', active: current === '/profile' }],
          footerAction: { key: 'logout', label: 'Logout', icon: 'logout', onClick: () => { void logout(); } },
        }}
        storageKey="dukaanhub-monitor-sidebar-collapsed"
        mobileOpen={mobileOpen}
        isMobile={isMobile}
        onMobileClose={() => setMobileOpen(false)}
        onItemClick={handleItemClick}
        onBack={() => setView('root')}
      />
      <div className="dashboard-main">
        {isMobile ? (
          <button
            type="button"
            className="mobile-sidebar-toggle"
            aria-label="Open sidebar"
            onClick={() => setMobileOpen(true)}
          >
            <Icon name="menu" size={18} />
          </button>
        ) : null}
        {children}
      </div>
    </div>
  );
}
