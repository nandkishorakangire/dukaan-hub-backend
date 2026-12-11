import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'admin-personal.postgres.schema.prisma',
  datasource: {
    // Use configured env URL only (no dummy local fallback).
    url: process.env.ADMIN_PERSONAL_DATABASE_URL || process.env.ADMIN_PERSONAL_PRIMARY_DATABASE_URL || process.env.DATABASE_URL || '',
  },
});
