import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'admin-personal.postgres.schema.prisma',
  datasource: {
    // Fallback keeps `prisma generate` working in CI when admin-personal Postgres isn't configured.
    url: process.env.ADMIN_PERSONAL_DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/admin_personal?schema=public',
  },
});
