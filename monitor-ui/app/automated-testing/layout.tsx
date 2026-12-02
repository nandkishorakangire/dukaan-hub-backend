import type { ReactNode } from 'react';

/**
 * The Automated Testing section navs now live in the root DashboardShell as a
 * second view inside the same sidebar, with a back button to the root navs.
 */
export default function AutomatedTestingLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
