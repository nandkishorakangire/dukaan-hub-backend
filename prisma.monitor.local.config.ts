import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const defaults = JSON.parse(readFileSync(resolve(process.cwd(), 'src/config/db-defaults.json'), 'utf8')) as { MONITOR_LOCAL_DATABASE_URL: string };

export default defineConfig({
  schema: 'prisma/monitor/local/monitor.schema.prisma',
  migrations: {
    path: 'prisma/monitor/local/migrations',
    seed: 'npx ts-node --transpile-only prisma/monitor/local/seed.ts',
  },
  datasource: {
    // Fallback keeps `prisma generate` working in CI when monitor DB isn't configured.
    url: process.env.MONITOR_PRIMARY_DATABASE_URL || process.env.MONITOR_LOCAL_DATABASE_URL || process.env.MONITOR_REPLICA_DATABASE_URL || defaults.MONITOR_LOCAL_DATABASE_URL,
  },
});
