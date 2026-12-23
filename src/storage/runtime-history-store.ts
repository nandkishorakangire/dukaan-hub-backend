import type { DbService } from '../db/db.service';
import type { SettingsService } from '../settings/settings.service';

/**
 * Version archive for runtime storage config.
 *
 * `database` keeps encrypted snapshots in app_settings (free, default).
 * `supabase` stores each snapshot in Supabase Vault (also included in the free
 * plan) and keeps only metadata + a vault reference in app_settings.
 *
 * Snapshots still contain AES-GCM encrypted secret values, so the vault is a
 * second layer, not the only one.
 */

export interface RuntimeConfigSnapshot {
  version?: number;
  updatedAt?: string;
  updatedBy?: string;
  values?: Record<string, string>;
}

export interface RuntimeHistoryMetadata {
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
  keys: string[];
  /** Vault reference; never returned to the API. */
  ref?: string;
}

export interface RuntimeHistoryStore {
  readonly kind: 'database' | 'supabase';
  append(snapshot: RuntimeConfigSnapshot): Promise<void>;
  list(): Promise<RuntimeHistoryMetadata[]>;
  load(version: number): Promise<RuntimeConfigSnapshot | null>;
  remove(version: number): Promise<void>;
}

const INDEX_KEY = 'runtime_storage_config_history_index';

function metadata(snapshot: RuntimeConfigSnapshot, ref?: string): RuntimeHistoryMetadata {
  return {
    version: snapshot.version ?? 0,
    updatedAt: snapshot.updatedAt ?? null,
    updatedBy: snapshot.updatedBy ?? null,
    keys: Object.keys(snapshot.values ?? {}).sort(),
    ...(ref ? { ref } : {}),
  };
}

function trim<T>(items: T[], limit: number): T[] {
  return limit > 0 ? items.slice(0, limit) : items;
}

function parseArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export class DatabaseRuntimeHistoryStore implements RuntimeHistoryStore {
  readonly kind = 'database' as const;

  constructor(
    private readonly settings: SettingsService,
    private readonly key: string,
    private readonly limit: number,
  ) {}

  private async read(): Promise<RuntimeConfigSnapshot[]> {
    return parseArray<RuntimeConfigSnapshot>(await this.settings.get(this.key));
  }

  async append(snapshot: RuntimeConfigSnapshot): Promise<void> {
    if (!snapshot.version) return;
    const items = await this.read();
    items.unshift(snapshot);
    await this.settings.set(this.key, JSON.stringify(trim(items, this.limit)));
  }

  async list(): Promise<RuntimeHistoryMetadata[]> {
    return (await this.read()).map((item) => metadata(item));
  }

  async load(version: number): Promise<RuntimeConfigSnapshot | null> {
    return (await this.read()).find((item) => item.version === version) ?? null;
  }

  async remove(version: number): Promise<void> {
    const items = (await this.read()).filter((item) => item.version !== version);
    await this.settings.set(this.key, JSON.stringify(items));
  }
}

export class SupabaseRuntimeHistoryStore implements RuntimeHistoryStore {
  readonly kind = 'supabase' as const;

  constructor(
    private readonly settings: SettingsService,
    private readonly db: DbService,
    private readonly limit: number,
  ) {}

  private async readIndex(): Promise<RuntimeHistoryMetadata[]> {
    return parseArray<RuntimeHistoryMetadata>(await this.settings.get(INDEX_KEY));
  }

  async append(snapshot: RuntimeConfigSnapshot): Promise<void> {
    if (!snapshot.version) return;
    const [created] = await this.db.$queryRawUnsafe<Array<{ id: string }>>(
      'select vault.create_secret($1, $2, $3) as id',
      JSON.stringify(snapshot),
      `runtime-storage-${snapshot.version}`,
      'Runtime storage configuration version',
    );
    const index = await this.readIndex();
    index.unshift(metadata(snapshot, String(created.id)));
    await this.settings.set(INDEX_KEY, JSON.stringify(trim(index, this.limit)));
  }

  async list(): Promise<RuntimeHistoryMetadata[]> {
    // The vault reference is internal; the dashboard only needs metadata.
    return (await this.readIndex()).map(({ ref: _ref, ...item }) => item);
  }

  async load(version: number): Promise<RuntimeConfigSnapshot | null> {
    const entry = (await this.readIndex()).find((item) => item.version === version);
    if (!entry?.ref) return null;
    const [row] = await this.db.$queryRawUnsafe<Array<{ decrypted_secret: string }>>(
      'select decrypted_secret from vault.decrypted_secrets where id = $1::uuid',
      entry.ref,
    );
    if (!row?.decrypted_secret) return null;
    try {
      return JSON.parse(row.decrypted_secret) as RuntimeConfigSnapshot;
    } catch {
      return null;
    }
  }

  async remove(version: number): Promise<void> {
    const index = (await this.readIndex()).filter((item) => item.version !== version);
    await this.settings.set(INDEX_KEY, JSON.stringify(index));
  }
}

export function createRuntimeHistoryStore(
  options: { mode: 'database' | 'supabase'; limit: number; key: string },
  settings: SettingsService,
  db: DbService,
): RuntimeHistoryStore {
  return options.mode === 'supabase'
    ? new SupabaseRuntimeHistoryStore(settings, db, options.limit)
    : new DatabaseRuntimeHistoryStore(settings, options.key, options.limit);
}
