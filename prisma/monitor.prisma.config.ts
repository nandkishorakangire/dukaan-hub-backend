import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'monitor.schema.prisma',
  datasource: {
    // Fallback keeps `prisma generate` working in CI when monitor DB isn't configured.
    url: process.env.MONITOR_DATABASE_URL || 'file:./prisma/monitor.db',
  },
});
