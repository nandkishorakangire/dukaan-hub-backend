import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'admin-personal.postgres.schema.prisma',
  datasource: {
    url: env('ADMIN_PERSONAL_DATABASE_URL'),
  },
});
