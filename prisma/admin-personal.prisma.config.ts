import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'admin-personal.schema.prisma',
  datasource: {
    // Fallback keeps `prisma generate` working in CI when admin-personal local DB isn't configured.
    url: process.env.ADMIN_PERSONAL_DATABASE_URL || 'file:./prisma/admin-personal.db',
  },
});
