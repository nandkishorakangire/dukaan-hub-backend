import { StorageRuntimeService } from './storage-runtime.service';

const MASTER = 'master-key';
const actor = { id: 'admin-1', name: 'Admin', role: 'system_admin' };

function setup(runtimeSecret = MASTER) {
  const values = new Map<string, string>();
  const settings = {
    get: jest.fn(async (key: string) => values.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
  } as any;
  const storage = { reloadRuntimeConfig: jest.fn() } as any;
  const audit = { log: jest.fn(async () => ({})) } as any;
  const config = {
    get: (key: string) => (key === 'storage.runtimeSecret' ? runtimeSecret : undefined),
  } as any;
  const db = { $queryRawUnsafe: jest.fn() } as any;
  const service = new StorageRuntimeService(config, settings, storage, audit, db);
  return { service, settings, storage, audit, values, db };
}

describe('StorageRuntimeService', () => {
  it('updates a secret without storing or returning the plaintext', async () => {
    const { service, storage, values } = setup();

    const result = await service.update(actor, {
      key: 'STORAGE_S3_SECRET_ACCESS_KEY',
      value: 'super-secret',
    });

    const raw = values.get('runtime_storage_config') as string;
    expect(raw).not.toContain('super-secret');
    expect(JSON.parse(raw).values.STORAGE_S3_SECRET_ACCESS_KEY).toMatch(/^enc:v1:/);
    expect(
      result.items.find((item) => item.key === 'STORAGE_S3_SECRET_ACCESS_KEY'),
    ).toMatchObject({ configured: true, value: null });
    expect(storage.reloadRuntimeConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ STORAGE_S3_SECRET_ACCESS_KEY: 'super-secret' }),
    );
  });

  it('ignores a blank input instead of re-sending an existing value', async () => {
    const { service, settings } = setup();
    await service.update(actor, { key: 'STORAGE_S3_REGION', value: '   ' });
    expect(settings.set).not.toHaveBeenCalled();
  });

  it('stores non-secret values and can clear an override', async () => {
    const { service, values } = setup();

    await service.update(actor, { key: 'STORAGE_S3_BUCKET', value: 'bucket-a' });
    expect(JSON.parse(values.get('runtime_storage_config') as string).values.STORAGE_S3_BUCKET).toBe(
      'bucket-a',
    );

    await service.update(actor, { key: 'STORAGE_S3_BUCKET', clear: true });
    expect(
      JSON.parse(values.get('runtime_storage_config') as string).values.STORAGE_S3_BUCKET,
    ).toBeUndefined();
  });

  it('rejects secrets when no runtime secret is configured', async () => {
    const { service } = setup('');
    await expect(
      service.update(actor, { key: 'STORAGE_S3_SECRET_ACCESS_KEY', value: 'x' }),
    ).rejects.toThrow();
  });

  it('rejects keys outside the allowlist', async () => {
    const { service } = setup();
    await expect(
      service.update(actor, { key: 'CDN_ALLOW_PRIVATE_HOSTS', value: 'true' }),
    ).rejects.toThrow();
  });

  it('reloads once per stored version', async () => {    const { service, storage, values } = setup();
    values.set('runtime_storage_version', '42');
    values.set(
      'runtime_storage_config',
      JSON.stringify({ version: 42, values: { STORAGE_S3_BUCKET: 'bucket-b' } }),
    );

    await service.refresh();
    await service.refresh();

    expect(storage.reloadRuntimeConfig).toHaveBeenCalledTimes(1);
    expect(storage.reloadRuntimeConfig).toHaveBeenCalledWith({
      STORAGE_S3_BUCKET: 'bucket-b',
    });
  });

  it('keeps version history and rolls back', async () => {
    const { service, values } = setup();

    await service.update(actor, { key: 'STORAGE_S3_BUCKET', value: 'a' });
    const firstVersion = JSON.parse(values.get('runtime_storage_config') as string).version;
    await service.update(actor, { key: 'STORAGE_S3_BUCKET', value: 'b' });

    const history = await service.history();
    expect(history.items.some((item) => item.version === firstVersion)).toBe(true);
    expect(history.items[0].keys).toContain('STORAGE_S3_BUCKET');

    await service.rollback(actor, firstVersion);
    expect(JSON.parse(values.get('runtime_storage_config') as string).values.STORAGE_S3_BUCKET).toBe(
      'a',
    );
  });

  it('rejects a rollback to an unknown version', async () => {
    const { service } = setup();
    await expect(service.rollback(actor, 123)).rejects.toThrow();
  });
});
