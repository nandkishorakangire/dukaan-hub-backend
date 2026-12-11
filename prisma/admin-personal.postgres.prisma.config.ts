import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'admin-personal.postgres.schema.prisma',
  datasource: {
    // Used by Prisma CLI generate/config resolution; runtime DB selection is handled in app code.
    url: process.env.ADMIN_PERSONAL_DATABASE_URL || process.env.ADMIN_PERSONAL_PRIMARY_DATABASE_URL || 'postgresql://127.0.0.1:5432/admin_personal?schema=public',
  },
});
