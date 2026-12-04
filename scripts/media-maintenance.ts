import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { UploadsService } from '../src/uploads/uploads.service';

async function main() {
  const command = process.argv[2] || 'help';
  const dryRun = process.argv.includes('--dry-run');
  const quarantineMissing = process.argv.includes('--quarantine-missing');
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Number(limitArg.split('=')[1]) : undefined;

  if (!['backfill', 'cleanup-orphans', 'help'].includes(command)) {
    console.error('Usage: ts-node -r tsconfig-paths/register scripts/media-maintenance.ts <backfill|cleanup-orphans> [--dry-run] [--limit=N] [--quarantine-missing]');
    process.exit(1);
  }
  if (command === 'help') {
    console.log('Usage: ts-node -r tsconfig-paths/register scripts/media-maintenance.ts <backfill|cleanup-orphans> [--dry-run] [--limit=N] [--quarantine-missing]');
    return;
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  try {
    const uploads = app.get(UploadsService);
    if (command === 'backfill') {
      const result = await uploads.backfillManagedMediaAssets({ dryRun, limit });
      console.log(JSON.stringify(result, null, 2));
    } else if (command === 'cleanup-orphans') {
      const result = await uploads.cleanupOrphanedMediaAssets({ dryRun, limit, quarantineMissing });
      console.log(JSON.stringify(result, null, 2));
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
