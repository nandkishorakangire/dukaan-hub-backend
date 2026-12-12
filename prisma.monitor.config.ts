import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/monitor/monitor.schema.prisma',
  migrations: {
    path: 'prisma/monitor/migrations',
    seed: 'npx ts-node --transpile-only prisma/monitor/seed.ts',
  },
  datasource: {
    // Use monitor-specific env URL only (never main app DATABASE_URL).
    url: process.env.MONITOR_PRIMARY_DATABASE_URL || process.env.MONITOR_LOCAL_DATABASE_URL || process.env.MONITOR_REPLICA_DATABASE_URL || '',
  },
});
