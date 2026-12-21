/**
 * Fills `media_assets.storage_bucket` for rows created before bucket tracking.
 *
 * Resolution order:
 *   1. the stored URL matches a configured bucket's public base URL;
 *   2. the driver has exactly one configured bucket;
 *   3. otherwise the row is reported as ambiguous and left untouched.
 *
 * Dry-run by default. Usage:
 *   npx ts-node scripts/backfill-storage-buckets.ts [--apply] [--env-file=.env.production]
 */
import 'reflect-metadata';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { s3BlocksFromEnv, type S3StorageConfig } from '../src/storage/storage-providers';

const { loadEnv } = require('./env-preference') as {
  loadEnv: (explicit?: string) => void;
};

const explicitEnv = process.argv.find((arg) => arg.startsWith('--env-file='))?.split('=')[1];
loadEnv(explicitEnv);

const apply = process.argv.includes('--apply');

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');

  const pool = new Pool({ connectionString });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  const blocks: Record<string, S3StorageConfig[]> = {
    s3: s3BlocksFromEnv('STORAGE_S3'),
    r2: s3BlocksFromEnv('STORAGE_R2'),
    b2: s3BlocksFromEnv('STORAGE_B2'),
    supabase: s3BlocksFromEnv('STORAGE_SUPABASE'),
  };

  try {
    const rows = await prisma.mediaAsset.findMany({
      where: { OR: [{ storage_bucket: '' }, { storage_alias: '' }] },
      select: {
        id: true,
        storage_driver: true,
        storage_bucket: true,
        storage_alias: true,
        storage_key: true,
        url: true,
      },
      orderBy: { created_at: 'asc' },
    });

    const summary = {
      dryRun: !apply,
      scanned: rows.length,
      resolved: 0,
      ambiguous: 0,
      unsupportedDriver: 0,
      applied: 0,
    };

    for (const row of rows) {
      const candidates = blocks[row.storage_driver];
      if (!candidates) {
        summary.unsupportedDriver += 1;
        continue;
      }

      const url = row.url ?? '';
      const byBucket = row.storage_bucket
        ? candidates.find((candidate) => candidate.bucket === row.storage_bucket)
        : undefined;
      const byUrl = candidates.find(
        (candidate) => candidate.publicBaseUrl && url.startsWith(`${candidate.publicBaseUrl}/`),
      );
      const target = byBucket ?? byUrl ?? (candidates.length === 1 ? candidates[0] : undefined);

      if (!target) {
        summary.ambiguous += 1;
        console.log(
          `ambiguous id=${row.id} driver=${row.storage_driver} key=${row.storage_key} url=${url || '-'}`,
        );
        continue;
      }

      summary.resolved += 1;
      if (apply) {
        await prisma.mediaAsset.update({
          where: { id: row.id },
          data: { storage_bucket: target.bucket, storage_alias: target.alias },
        });
        summary.applied += 1;
      }
    }

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
