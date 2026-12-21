import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EMPTY_S3_CONFIG, emptyS3ConfigMap } from './storage-providers';
import { StorageService } from './storage.service';

/**
 * Real S3-compatible integration test (MinIO/LocalStack/staging bucket).
 * Skipped unless STORAGE_INTEGRATION_* is configured:
 *
 *   docker compose up -d minio
 *   STORAGE_INTEGRATION_ENDPOINT=http://127.0.0.1:9000 \
 *   STORAGE_INTEGRATION_BUCKET=dukaanhub-test \
 *   STORAGE_INTEGRATION_ACCESS_KEY_ID=minioadmin \
 *   STORAGE_INTEGRATION_SECRET_ACCESS_KEY=minioadmin \
 *   npx jest src/storage/storage.integration.spec.ts --runInBand
 */
const endpoint = process.env.STORAGE_INTEGRATION_ENDPOINT;
const bucket = process.env.STORAGE_INTEGRATION_BUCKET;
const accessKeyId = process.env.STORAGE_INTEGRATION_ACCESS_KEY_ID;
const secretAccessKey = process.env.STORAGE_INTEGRATION_SECRET_ACCESS_KEY;
const enabled = Boolean(endpoint && bucket && accessKeyId && secretAccessKey);

jest.setTimeout(60000);

(enabled ? describe : describe.skip)('StorageService S3 integration', () => {
  let root: string;
  let service: StorageService;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'storage-integration-'));

    const blocks = emptyS3ConfigMap();
    blocks.s3 = [
      {
        ...EMPTY_S3_CONFIG,
        alias: 'integration',
        bucket: bucket as string,
        region: 'us-east-1',
        endpoint: endpoint as string,
        accessKeyId: accessKeyId as string,
        secretAccessKey: secretAccessKey as string,
        forcePathStyle: true,
        publicBaseUrl: `${endpoint}/${bucket}`,
      },
    ];

    const values: Record<string, unknown> = {
      'storage.driver': 's3',
      'storage.localRoot': root,
      'storage.privateAccessTtlSeconds': 300,
      'storage.s3Compatible': blocks,
      'storage.unknownBucketPolicy': 'fail',
      'storage.replicateTo': [],
      publicBaseUrl: 'http://127.0.0.1:4000',
    };
    service = new StorageService({ get: (key: string) => values[key] } as any);

    const client = new S3Client({
      region: 'us-east-1',
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: accessKeyId as string, secretAccessKey: secretAccessKey as string },
    });
    await client
      .send(new CreateBucketCommand({ Bucket: bucket as string }))
      .catch(() => undefined);
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes, reads, signs and deletes through a real bucket', async () => {
    const payload = Buffer.from('dukaanhub storage integration');
    const file = {
      buffer: payload,
      mimetype: 'text/plain',
      originalname: 'integration.txt',
      size: payload.length,
    } as any;

    const stored = await service.saveMedia(file, 'document', {
      creatorId: 'integration-user',
      visibility: 'public',
    });

    expect(stored.bucket).toBe(bucket);
    expect(stored.bucketAlias).toBe('integration');
    expect(await service.objectExists(stored.driver, stored.key, stored.bucket)).toBe(true);
    expect((await service.readObject(stored.driver, stored.key, stored.bucket)).toString()).toBe(
      payload.toString(),
    );
    expect(await service.getAccessUrl(stored.driver, stored.key, 'public', stored.bucket)).toBe(
      `${endpoint}/${bucket}/${stored.key}`,
    );

    await service.deleteObject(stored.driver, stored.key, stored.bucket);
    expect(await service.objectExists(stored.driver, stored.key, stored.bucket)).toBe(false);
  });
});
