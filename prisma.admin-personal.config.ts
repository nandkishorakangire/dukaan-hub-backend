import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/admin-personal/admin-personal.schema.prisma',
  migrations: {
    path: 'prisma/admin-personal/migrations',
    seed: 'npx ts-node --transpile-only prisma/admin-personal/seed.ts',
  },
  datasource: {
    // Use admin-personal-specific env URL only (never main app DATABASE_URL).
    url: process.env.ADMIN_PERSONAL_PRIMARY_DATABASE_URL || process.env.ADMIN_PERSONAL_DATABASE_URL || '',
  },
});
