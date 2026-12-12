import 'dotenv/config';
import { defineConfig } from 'prisma/config';

function withDbNameOverride(url: string): string {
  const dbName = (process.env.DATABASE_NAME || process.env.DB_NAME || '').trim();
  if (!url || !dbName) return url;
  try {
    const u = new URL(url);
    if (!/^postgres(ql)?:$/i.test(u.protocol)) return url;
    u.pathname = `/${encodeURIComponent(dbName)}`;
    return u.toString();
  } catch {
    return url;
  }
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'npx ts-node --transpile-only prisma/seed.ts',
  },
  datasource: {
    url: withDbNameOverride(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || ''),
  },
});
