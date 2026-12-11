import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'monitor.schema.prisma',
  datasource: {
    url: env('MONITOR_DATABASE_URL'),
  },
});
