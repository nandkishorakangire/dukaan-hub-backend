import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/streaming/streaming.schema.prisma',
  migrations: {
    path: 'prisma/streaming/migrations',
    seed: 'npx ts-node --transpile-only prisma/streaming/seed.ts',
  },
  datasource: {
    url: process.env.STREAMING_DATABASE_URL || '',
  },
});
