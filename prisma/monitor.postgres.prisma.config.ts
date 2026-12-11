import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'monitor.postgres.schema.prisma',
  datasource: {
    // Use configured monitor env URL only (no dummy local fallback).
    url: process.env.MONITOR_DATABASE_URL || '',
  },
});
