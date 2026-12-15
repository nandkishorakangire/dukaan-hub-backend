import * as fs from 'node:fs';
import * as dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// Preferred env files: production only when NODE_ENV=production is specified
// (or vars were already injected by scripts/prisma.js -e), otherwise local
// development files first. dotenv does not override already-set variables, so
// earlier candidates win over later ones.
const envCandidates =
  process.env.NODE_ENV === 'production'
    ? ['.env.production.local', '.env.production', '.env.local', '.env']
    : ['.env.development.local', '.env.development', '.env.local', '.env'];
for (const envFile of envCandidates) {
  if (fs.existsSync(envFile)) dotenv.config({ path: envFile });
}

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
