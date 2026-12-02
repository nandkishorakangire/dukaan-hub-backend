import type { Metadata } from 'next';
import DashboardShell from './components/DashboardShell';
import './globals.css';

export const metadata: Metadata = {
  title: 'DukaanHub · Server Monitor',
  description:
    'Live server health, traffic analytics, resource usage, Prometheus metrics and automated test results for DukaanHub.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <DashboardShell>{children}</DashboardShell>
      </body>
    </html>
  );
}
