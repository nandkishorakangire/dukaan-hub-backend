/**
 * Uploads the backend `public/` folder to every configured S3-compatible
 * bucket (Supabase Storage, R2, B2, S3) so serverless deployments can serve it.
 *
 * Usage:
 *   npm run sync:public-assets -- [--dry-run] [--env-file=.env.production]
 *
 * Keys mirror the served paths (`public/assets/...`), so each object's public
 * URL is `<PUBLIC_BASE_URL>/public/assets/...`.
 */
import 'reflect-metadata';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { s3BlocksFromEnv, type S3StorageConfig } from '../src/storage/storage-providers';

const { loadEnv } = require('./env-preference') as {
  loadEnv: (explicit?: string) => void;
};

const MIME_BY_EXTENSION: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html',
  '.txt': 'text/plain',
};

function mimeFor(file: string): string {
  return MIME_BY_EXTENSION[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function activeBlocks(): S3StorageConfig[] {
  const driver = (process.env.STORAGE_DRIVER ?? '').trim().toLowerCase() ||
    (process.env.STORAGE_S3_BUCKET ? 's3' : 'local');
  const own = s3BlocksFromEnv(`STORAGE_${driver.toUpperCase()}`);
  if (own.length > 0) return own;
  return s3BlocksFromEnv('STORAGE_S3');
}

function clientFor(block: S3StorageConfig): S3Client {
  return new S3Client({
    region: block.region || 'us-east-1',
    endpoint: block.endpoint,
    forcePathStyle: block.forcePathStyle,
    credentials: {
      accessKeyId: block.accessKeyId,
      secretAccessKey: block.secretAccessKey,
    },
  });
}

async function main() {
  const explicitEnv = process.argv
    .find((arg) => arg.startsWith('--env-file='))
    ?.split('=')[1];
  loadEnv(explicitEnv);

  const dryRun = process.argv.includes('--dry-run');
  const root = resolve(process.cwd(), 'public');
  const files = await walk(root).catch(() => [] as string[]);
  if (files.length === 0) {
    console.log(`No files found under ${root}`);
    return;
  }

  const blocks = activeBlocks();
  if (blocks.length === 0) {
    console.log('No S3-compatible buckets configured; nothing to upload.');
    return;
  }

  let uploaded = 0;
  for (const block of blocks) {
    const client = dryRun ? null : clientFor(block);
    if (!dryRun && (!block.endpoint || !block.accessKeyId || !block.secretAccessKey)) {
      throw new Error(`Bucket "${block.bucket}" is missing endpoint or credentials`);
    }

    for (const file of files) {
      const rel = relative(root, file).split(sep).join('/');
      const key = [block.prefix, 'public', rel].filter(Boolean).join('/');
      const url = block.publicBaseUrl ? `${block.publicBaseUrl}/${key}` : key;

      if (client) {
        await client.send(
          new PutObjectCommand({
            Bucket: block.bucket,
            Key: key,
            Body: await readFile(file),
            ContentType: mimeFor(file),
            CacheControl: 'public, max-age=31536000, immutable',
          }),
        );
        uploaded += 1;
      }
      console.log(`${dryRun ? '[dry-run] ' : ''}${block.bucket}: ${key} -> ${url}`);
    }
  }

  console.log(
    dryRun
      ? `Would upload ${files.length} file(s) to ${blocks.length} bucket(s).`
      : `Uploaded ${uploaded} file(s) to ${blocks.length} bucket(s).`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
