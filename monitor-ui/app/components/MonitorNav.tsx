import Link from 'next/link';
import { Icon } from './ui';

const TABS = [
  { key: 'overview', label: 'Overview', href: '/', icon: 'activity' },
  { key: 'database', label: 'Database', href: '/database/', icon: 'database' },
  { key: 'jobs', label: 'Jobs', href: '/jobs/', icon: 'pulse' },
  { key: 'services', label: 'Services', href: '/services/', icon: 'server' },
  { key: 'settings', label: 'Server Settings', href: '/settings/', icon: 'server' },
  { key: 'utilities', label: 'Utilities', href: '/utilities/', icon: 'pulse' },
  { key: 'shell', label: 'Shell', href: '/shell/', icon: 'terminal' },
  { key: 'routes', label: 'API Routes', href: '/routes/', icon: 'requests' },
  { key: 'activity', label: 'Activity Logs', href: '/activity-logs/', icon: 'activity' },
  { key: 'policies', label: 'Policies', href: '/policies/', icon: 'settings' },
] as const;

export type MonitorTab = (typeof TABS)[number]['key'];

export default function MonitorNav({ active }: { active: MonitorTab }) {
  return (
    <nav className="tabs" aria-label="Monitor sections">
      {TABS.map((tab) => (
        <Link
          key={tab.key}
          className={`tab ${active === tab.key ? 'active' : ''}`}
          href={tab.href}
          aria-current={active === tab.key ? 'page' : undefined}
        >
          <Icon name={tab.icon} size={15} /> {tab.label}
        </Link>
      ))}
    </nav>
  );
}
