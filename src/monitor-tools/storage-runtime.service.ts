import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { DbService } from '../db/db.service';
import { SettingsService } from '../settings/settings.service';
import { StorageService } from '../storage/storage.service';
import {
  decodeRuntimeValues,
  encryptRuntimeSecret,
  normalizeRuntimeValue,
  RUNTIME_STORAGE_KEYS,
  runtimeStorageKey,
} from '../storage/runtime-config';
import {
  createRuntimeHistoryStore,
  type RuntimeConfigSnapshot,
  type RuntimeHistoryStore,
} from '../storage/runtime-history-store';

const CONFIG_KEY = 'runtime_storage_config';
const VERSION_KEY = 'runtime_storage_version';
const HISTORY_KEY = 'runtime_storage_config_history';
const POLL_MS = 5000;

type RuntimeConfigRow = RuntimeConfigSnapshot;

/**
 * Lets a system admin update a narrow set of storage endpoint/credential
 * settings from the monitor dashboard and apply them without a restart.
 *
 * Instances poll a version key every few seconds, so a change propagates to
 * every running process. Secret inputs are write-only: they are encrypted with
 * STORAGE_RUNTIME_SECRET before storage and never returned by the API.
 */
@Injectable()
export class StorageRuntimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorageRuntimeService.name);
  private readonly runtimeSecret: string;
  private readonly historyLimit: number;
  private readonly historyStore: RuntimeHistoryStore;
  private timer: NodeJS.Timeout | null = null;
  private loadedVersion = '__initial__';
  private refreshing: Promise<void> | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    db: DbService,
  ) {
    this.runtimeSecret = this.config.get<string>('storage.runtimeSecret') ?? '';
    this.historyLimit = Number(this.config.get<number>('storage.runtimeHistoryLimit') ?? 20);
    this.historyStore = createRuntimeHistoryStore(
      {
        mode: this.config.get<string>('storage.secretVault') === 'supabase' ? 'supabase' : 'database',
        limit: this.historyLimit,
        key: HISTORY_KEY,
      },
      this.settings,
      db,
    );
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.refresh(), POLL_MS);
    this.timer.unref?.();
    void this.refresh();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async readRow(): Promise<RuntimeConfigRow | null> {
    const raw = await this.settings.get(CONFIG_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as RuntimeConfigRow;
    } catch {
      return null;
    }
  }

  /** Archives the replaced config (encrypted secret values included). */
  private async appendHistory(row: RuntimeConfigRow | null): Promise<void> {
    if (!row?.version) return;
    await this.historyStore.append(row);
  }

  /** Reloads overrides when the stored version changed (or `force`). */
  async refresh(force = false): Promise<void> {
    if (this.refreshing) return this.refreshing;

    this.refreshing = (async () => {
      const version = (await this.settings.get(VERSION_KEY)) ?? '';
      if (!force && version === this.loadedVersion) return;

      const row = await this.readRow();
      let values: Record<string, string> = {};
      try {
        values = decodeRuntimeValues(row ? JSON.stringify(row) : null, this.runtimeSecret);
      } catch (error: any) {
        this.logger.error(`Cannot decrypt runtime storage config: ${error?.message || error}`);
        return;
      }

      this.storage.reloadRuntimeConfig(values);
      this.loadedVersion = version;
    })()
      .catch((error: any) =>
        this.logger.warn(`Runtime storage refresh failed: ${error?.message || error}`),
      )
      .finally(() => {
        this.refreshing = null;
      });

    return this.refreshing;
  }

  /** Metadata only: secret values are never returned. */
  async list() {
    const row = await this.readRow();
    const overridden = new Set(Object.keys(row?.values ?? {}));
    return {
      version: row?.version ?? 0,
      updatedAt: row?.updatedAt ?? null,
      updatedBy: row?.updatedBy ?? null,
      secretStorageEnabled: Boolean(this.runtimeSecret),
      items: RUNTIME_STORAGE_KEYS.map((meta) => ({
        key: meta.key,
        label: meta.label,
        secret: meta.secret,
        configured: overridden.has(meta.key),
        value:
          meta.secret || !overridden.has(meta.key)
            ? null
            : (row?.values?.[meta.key] ?? null),
      })),
    };
  }

  /** Version metadata only: values stay server-side. */
  async history() {
    return {
      limit: this.historyLimit,
      items: await this.historyStore.list(),
    };
  }

  /** Restores a stored version as a new version (the current one stays in history). */
  async rollback(actor: { id: string; name?: string; role?: string }, version: number) {
    const target = await this.historyStore.load(version);
    if (!target) throw new BadRequestException('Version not found in storage config history');

    const current = await this.readRow();
    await this.appendHistory(current?.version ? current : null);
    await this.historyStore.remove(version);

    const next: RuntimeConfigRow = {
      ...target,
      version: Date.now(),
      updatedAt: new Date().toISOString(),
      updatedBy: actor.id,
    };
    await this.settings.set(CONFIG_KEY, JSON.stringify(next));
    await this.settings.set(VERSION_KEY, String(next.version));
    await this.audit
      .log({
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.role ?? 'system_admin',
        source: 'monitor',
        action: 'storage.runtime.rollback',
        entityType: 'storage_config',
        entityId: String(version),
        details: { rollbackTo: version } as any,
      })
      .catch(() => undefined);

    await this.refresh(true);
    return this.list();
  }

  /**
   * Updates one key. An empty value is a no-op (the UI never pre-fills existing
   * values); `clear` removes the override and falls back to the env config.
   */
  async update(
    actor: { id: string; name?: string; role?: string },
    input: { key?: string; value?: string; clear?: boolean },
  ) {
    const key = (input?.key ?? '').trim();
    const meta = runtimeStorageKey(key);
    if (!meta) throw new BadRequestException('Key is not runtime-editable');

    const row = (await this.readRow()) ?? { values: {} };
    const values = { ...(row.values ?? {}) };

    if (input?.clear === true) {
      delete values[key];
    } else {
      const value = normalizeRuntimeValue(meta, input?.value);
      if (!value) return this.list();
      if (meta.secret && !this.runtimeSecret) {
        throw new BadRequestException(
          'STORAGE_RUNTIME_SECRET is required to store credentials at runtime',
        );
      }
      values[key] = meta.secret ? encryptRuntimeSecret(value, this.runtimeSecret) : value;
    }

    const next: RuntimeConfigRow = {
      version: Date.now(),
      updatedAt: new Date().toISOString(),
      updatedBy: actor.id,
      values,
    };
    await this.appendHistory(row.version ? row : null);
    await this.settings.set(CONFIG_KEY, JSON.stringify(next));
    await this.settings.set(VERSION_KEY, String(next.version));
    await this.audit
      .log({
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.role ?? 'system_admin',
        source: 'monitor',
        action: input?.clear ? 'storage.runtime.clear' : 'storage.runtime.update',
        entityType: 'storage_config',
        entityId: key,
        details: { key, secret: meta.secret } as any,
      })
      .catch(() => undefined);

    await this.refresh(true);
    return this.list();
  }
}
