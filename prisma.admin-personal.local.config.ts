import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const defaults = JSON.parse(readFileSync(resolve(process.cwd(), 'src/config/db-defaults.json'), 'utf8')) as { ADMIN_PERSONAL_LOCAL_DATABASE_URL: string };

export default defineConfig({
  schema: 'prisma/admin-personal/local/admin-personal.schema.prisma',
  migrations: {
    path: 'prisma/admin-personal/local/migrations',
    seed: 'npx ts-node --transpile-only prisma/admin-personal/local/seed.ts',
  },
  datasource: {
    // Fallback keeps `prisma generate` working in CI when admin-personal local DB isn't configured.
    url: process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL || process.env.ADMIN_PERSONAL_REPLICA_DATABASE_URL || defaults.ADMIN_PERSONAL_LOCAL_DATABASE_URL,
  },
});
