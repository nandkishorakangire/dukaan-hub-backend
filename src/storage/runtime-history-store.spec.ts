import {
  createRuntimeHistoryStore,
  DatabaseRuntimeHistoryStore,
  SupabaseRuntimeHistoryStore,
} from './runtime-history-store';

function fakeSettings(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    get: jest.fn(async (key: string) => values.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
  } as any;
}

describe('DatabaseRuntimeHistoryStore', () => {
  it('appends newest first, loads, removes and enforces the limit', async () => {
    const store = new DatabaseRuntimeHistoryStore(fakeSettings(), 'history', 2);
    await store.append({ version: 1, values: { A: '1' } });
    await store.append({ version: 2 });
    await store.append({ version: 3 });

    expect((await store.list()).map((item) => item.version)).toEqual([3, 2]);
    expect(await store.load(3)).toMatchObject({ version: 3 });

    await store.remove(3);
    expect((await store.list()).map((item) => item.version)).toEqual([2]);
  });
});

describe('SupabaseRuntimeHistoryStore', () => {
  it('stores payloads in Supabase Vault and keeps only metadata in settings', async () => {
    const settings = fakeSettings();
    const db = {
      $queryRawUnsafe: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'vault-1' }])
        .mockResolvedValueOnce([
          { decrypted_secret: JSON.stringify({ version: 1, values: { A: '1' } }) },
        ]),
    } as any;

    const store = new SupabaseRuntimeHistoryStore(settings, db, 10);
    await store.append({ version: 1, values: { A: '1' } });

    expect(db.$queryRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('vault.create_secret'),
      expect.any(String),
      'runtime-storage-1',
      expect.any(String),
    );

    const list = await store.list();
    expect(list[0]).toMatchObject({ version: 1, keys: ['A'] });
    expect(list[0].ref).toBeUndefined();
    expect(settings.values.get('runtime_storage_config_history_index')).toContain('vault-1');

    expect(await store.load(1)).toMatchObject({ version: 1 });
    await store.remove(1);
    expect(await store.list()).toEqual([]);
  });
});

describe('createRuntimeHistoryStore', () => {
  it('selects the configured backend', () => {
    const settings = fakeSettings();
    const db = {} as any;
    expect(
      createRuntimeHistoryStore({ mode: 'database', limit: 20, key: 'history' }, settings, db).kind,
    ).toBe('database');
    expect(
      createRuntimeHistoryStore({ mode: 'supabase', limit: 20, key: 'history' }, settings, db).kind,
    ).toBe('supabase');
  });
});
