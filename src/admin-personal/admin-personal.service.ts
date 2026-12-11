import { HttpException, HttpStatus, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdminPersonalDbContext } from './admin-personal-db-context';
import { JobsService } from '../jobs/jobs.service';
import { DbGatewayClient } from '../common/db-gateway.client';
import { DbAdapter } from '../db/db.service';

type UpsertProfileDto = {
  display_name?: string | null;
  bio?: string | null;
  timezone?: string | null;
  avatar_url?: string | null;
  preferences_json?: string | null;
};

type UpsertNoteDto = {
  title?: string;
  content?: string | null;
  is_pinned?: boolean;
};

type SyncTrigger = 'startup' | 'scheduled' | 'manual' | 'watcher' | 'daily';

@Injectable()
export class AdminPersonalService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AdminPersonalService.name);
  private syncTimer: NodeJS.Timeout | null = null;
  private dailyTimer: NodeJS.Timeout | null = null;
  private watcherTimer: NodeJS.Timeout | null = null;
  private lastSyncResult: any = null;
  private syncInFlight: Promise<any> | null = null;
  private nextDailyRunAt: string | null = null;
  private manualRateWindow = new Map<string, { count: number; resetAt: number }>();
  private gateway: DbGatewayClient | null = null;
  private readonly primaryDb: DbAdapter | null;
  private readonly replicaDb: DbAdapter | null;

  constructor(
    private readonly dbContext: AdminPersonalDbContext,
    private readonly config: ConfigService,
    @Optional() private readonly jobs?: JobsService,
  ) {
    const url = String(this.config.get('adminPersonal.dbGatewayUrl') || this.config.get('DB_GATEWAY_URL') || '').trim();
    const token = String(this.config.get('adminPersonal.dbGatewayToken') || this.config.get('DB_GATEWAY_TOKEN') || '').trim();
    if (url) this.gateway = new DbGatewayClient(url, token || undefined);
    this.primaryDb = dbContext.primaryDb;
    this.replicaDb = dbContext.replicaDb;
  }

  private getPrimaryDb(): DbAdapter {
    if (!this.primaryDb || !this.dbContext.enabled) {
      throw new HttpException('Admin personal DB is not configured (ADMIN_PERSONAL_DATABASE_URL is not set)', HttpStatus.SERVICE_UNAVAILABLE);
    }
    return this.primaryDb;
  }

  async onModuleInit() {
    if (!this.dbContext.enabled) return;
    if (!(this.dbContext.replicaEnabled && this.dbContext.replica)) return;

    // Register with generalized jobs system (preferred). Fallback to internal timers if jobs service unavailable.
    if (this.jobs) {
      try {
        this.jobs.register({
          id: 'admin-personal-db-sync',
          name: 'Admin personal DB sync',
          description: 'Two-way merge sync (no-delete) between managed Postgres primary and local SQLite replica for admin personal DB.',
          enabled: true,
          scheduleType: this.config.get<boolean>('adminPersonal.syncDailyEnabled') ? 'daily' : 'interval',
          dailyHour: this.dailyHour(),
          dailyMinute: this.dailyMinute(),
          intervalMinutes: Number(this.config.get<number>('adminPersonal.syncIntervalMinutes') ?? 1440),
          timeoutMs: 120000,
          maxRetries: Number(this.config.get<number>('adminPersonal.syncMaxRetries') ?? 2),
          retryDelayMs: Number(this.config.get<number>('adminPersonal.syncRetryDelayMs') ?? 5000),
          rateLimitPerMinute: Number(this.config.get<number>('adminPersonal.syncManualRateLimitPerMinute') ?? 6),
          run: async ({ trigger }) => this.runScheduledSync(trigger as any),
        });
        this.logger.log('Admin personal DB sync registered in JobsService');
        // Still run startup sync once.
        void this.runScheduledSync('startup');
        return;
      } catch (e: any) {
        this.logger.warn(`JobsService registration failed, falling back to internal scheduler: ${e?.message || e}`);
      }
    }

    // Fallback internal scheduler
    void this.runScheduledSync('startup');
    const minutes = Number(this.config.get<number>('adminPersonal.syncIntervalMinutes') ?? 1440);
    const dailyEnabled = !!this.config.get<boolean>('adminPersonal.syncDailyEnabled');
    if (minutes > 0 && !dailyEnabled) {
      this.syncTimer = setInterval(() => { void this.runScheduledSync('scheduled'); }, minutes * 60 * 1000);
      this.syncTimer.unref?.();
      this.logger.log(`Admin personal DB sync interval scheduled every ${minutes} minute(s)`);
    }
    if (dailyEnabled) {
      this.scheduleNextDailyRun();
      this.logger.log(`Admin personal DB daily sync scheduled at ${this.pad2(this.dailyHour())}:${this.pad2(this.dailyMinute())} (server time)`);
    }
    const watcherSeconds = Number(this.config.get<number>('adminPersonal.syncWatcherIntervalSeconds') ?? 0);
    if (watcherSeconds > 0) {
      this.watcherTimer = setInterval(() => { void this.runScheduledSync('watcher'); }, watcherSeconds * 1000);
      this.watcherTimer.unref?.();
      this.logger.log(`Admin personal DB watcher polling enabled every ${watcherSeconds} second(s)`);
    }
  }

  onModuleDestroy() {
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (this.dailyTimer) clearTimeout(this.dailyTimer);
    if (this.watcherTimer) clearInterval(this.watcherTimer);
    this.syncTimer = null;
    this.dailyTimer = null;
    this.watcherTimer = null;
  }

  private get primary() { return this.dbContext.primary; }
  private get replica() { return this.dbContext.replica; }
  getLastSyncResult() { return this.lastSyncResult; }

  private isSqliteBusyError(e: any) {
    const msg = String(e?.message || e || '').toLowerCase();
    return msg.includes('sqlite_busy') || msg.includes('database is locked') || msg.includes('database is busy') || msg.includes('sqlit e_busy');
  }

  private async withDbRetry<T>(fn: () => Promise<T>, label: string, maxAttempts = 5): Promise<T> {
    let lastErr: any;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await fn();
      } catch (e: any) {
        lastErr = e;
        if (!this.isSqliteBusyError(e) || attempt === maxAttempts) throw e;
        const delay = Math.min(250 * attempt, 1500);
        this.logger.warn(`SQLite busy/locked (${label}), retry ${attempt}/${maxAttempts} in ${delay}ms`);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    throw lastErr;
  }

  private dailyHour() { return Math.min(23, Math.max(0, Number(this.config.get<number>('adminPersonal.syncDailyHour') ?? 0))); }
  private dailyMinute() { return Math.min(59, Math.max(0, Number(this.config.get<number>('adminPersonal.syncDailyMinute') ?? 0))); }
  private pad2(n: number) { return String(n).padStart(2, '0'); }

  private scheduleNextDailyRun() {
    if (this.dailyTimer) clearTimeout(this.dailyTimer);
    const now = new Date();
    const next = new Date(now);
    next.setHours(this.dailyHour(), this.dailyMinute(), 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    this.nextDailyRunAt = next.toISOString();
    const ms = Math.max(1000, next.getTime() - now.getTime());
    this.dailyTimer = setTimeout(() => {
      void this.runScheduledSync('daily').finally(() => this.scheduleNextDailyRun());
    }, ms);
    this.dailyTimer.unref?.();
  }

  private async withAdvisoryLock<T>(fn: () => Promise<T>): Promise<T | { ok: false; skipped: true; reason: string }> {
    // Multi-instance guard: when primary is Postgres, use advisory lock so only one instance runs scheduled sync.
    if (this.dbContext.primaryProvider !== 'postgresql') return fn();
    const key1 = 728191;
    const key2 = 42107;
    const locked = await (this.primary as any).$queryRawUnsafe(`SELECT pg_try_advisory_lock($1::int, $2::int) AS locked`, key1, key2).catch(() => [{ locked: true }]);
    const got = !!(locked?.[0]?.locked ?? locked?.[0]?.pg_try_advisory_lock);
    if (!got) return { ok: false, skipped: true, reason: 'another_instance_running' };
    try {
      return await fn();
    } finally {
      await (this.primary as any).$queryRawUnsafe(`SELECT pg_advisory_unlock($1::int, $2::int)`, key1, key2).catch(() => undefined);
    }
  }

  assertManualSyncAllowed(key: string) {
    const limit = Math.max(1, Number(this.config.get<number>('adminPersonal.syncManualRateLimitPerMinute') ?? 6));
    const now = Date.now();
    const windowMs = 60_000;
    const cur = this.manualRateWindow.get(key);
    if (!cur || cur.resetAt <= now) {
      this.manualRateWindow.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }
    if (cur.count >= limit) {
      throw new HttpException(`Manual sync rate limit exceeded (${limit}/minute). Try again later.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    cur.count += 1;
  }

  private async runScheduledSync(trigger: SyncTrigger) {
    if (this.syncInFlight) return this.syncInFlight;
    this.syncInFlight = (async () => {
      const maxRetries = Math.max(0, Number(this.config.get<number>('adminPersonal.syncMaxRetries') ?? 2));
      const retryDelayMs = Math.max(250, Number(this.config.get<number>('adminPersonal.syncRetryDelayMs') ?? 5000));
      let lastErr: any = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const run = async () => {
            const result = await this.syncStores(trigger, attempt);
            this.lastSyncResult = result;
            return result;
          };
          // For scheduled/daily/watcher/startup use advisory lock in multi-instance postgres mode.
          const result = (trigger === 'manual') ? await run() : await this.withAdvisoryLock(run);
          if ((result as any)?.skipped) this.lastSyncResult = result;
          return result;
        } catch (e: any) {
          lastErr = e;
          if (attempt < maxRetries) {
            this.logger.warn(`Admin personal ${trigger} sync attempt ${attempt + 1} failed, retrying: ${e?.message || e}`);
            await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
          }
        }
      }
      const result = { ok: false, trigger, error: lastErr?.message || String(lastErr), at: new Date().toISOString() };
      this.lastSyncResult = result;
      this.logger.warn(`Admin personal ${trigger} sync failed: ${result.error}`);
      return result;
    })().finally(() => { this.syncInFlight = null; });
    return this.syncInFlight;
  }

  async status() {
    const result: any = {
      primary: { provider: this.dbContext.primaryProvider, ok: false },
      replica: this.dbContext.replicaEnabled ? { provider: this.dbContext.replicaProvider, ok: false, enabled: true } : { enabled: false },
      strategy: this.dbContext.replicaEnabled ? 'primary-managed-postgres-with-local-sqlite-replica' : 'single-store',
      sync: {
        enabled: !!(this.dbContext.replicaEnabled && this.dbContext.replica),
        intervalMinutes: Number(this.config.get<number>('adminPersonal.syncIntervalMinutes') ?? 1440),
        dailyEnabled: !!this.config.get<boolean>('adminPersonal.syncDailyEnabled'),
        dailyAt: `${this.pad2(this.dailyHour())}:${this.pad2(this.dailyMinute())}`,
        nextDailyRunAt: this.nextDailyRunAt,
        watcherIntervalSeconds: Number(this.config.get<number>('adminPersonal.syncWatcherIntervalSeconds') ?? 0),
        mode: 'two-way-merge-no-delete (last-updated-wins, bootstrap-safe)',
        lock: this.dbContext.primaryProvider === 'postgresql' ? 'postgres-advisory-lock-for-scheduled-runs' : 'in-process-single-flight',
        manualRateLimitPerMinute: Number(this.config.get<number>('adminPersonal.syncManualRateLimitPerMinute') ?? 6),
        inFlight: !!this.syncInFlight,
        lastResult: this.lastSyncResult,
      },
    };
    try { await (this.primary as any).$queryRaw`SELECT 1`; result.primary.ok = true; } catch (e: any) { result.primary.error = e?.message || String(e); }
    if (this.replica) {
      try { await (this.replica as any).$queryRaw`SELECT 1`; result.replica.ok = true; } catch (e: any) { result.replica.error = e?.message || String(e); }
    }
    return result;
  }

  private newer(a: any, b: any) {
    const at = new Date(a?.updated_at || a?.created_at || 0).getTime();
    const bt = new Date(b?.updated_at || b?.created_at || 0).getTime();
    return at >= bt ? a : b;
  }

  private profileData(p: any) {
    return {
      id: p.id, monitor_user_id: p.monitor_user_id, display_name: p.display_name ?? null, bio: p.bio ?? null,
      timezone: p.timezone ?? null, avatar_url: p.avatar_url ?? null, preferences_json: p.preferences_json ?? null,
      created_at: p.created_at, updated_at: p.updated_at,
    };
  }

  private noteData(n: any) {
    return {
      id: n.id, monitor_user_id: n.monitor_user_id, profile_id: n.profile_id ?? null, title: n.title,
      content: n.content ?? null, is_pinned: !!n.is_pinned, created_at: n.created_at, updated_at: n.updated_at,
    };
  }

  private async upsertProfile(db: DbAdapter, p: any) {
    const data = this.profileData(p);
    await this.withDbRetry(() => db.upsert('adminPersonalProfile', {
      where: { monitor_user_id: data.monitor_user_id },
      create: data,
      update: { display_name: data.display_name, bio: data.bio, timezone: data.timezone, avatar_url: data.avatar_url, preferences_json: data.preferences_json, updated_at: data.updated_at },
    }), 'upsertProfile');
  }

  private async upsertNote(db: DbAdapter, n: any) {
    const data = this.noteData(n);
    await this.withDbRetry(() => db.upsert('adminPersonalProfile', { where: { monitor_user_id: data.monitor_user_id }, create: { monitor_user_id: data.monitor_user_id }, update: {} }), 'upsertNote.ensureProfile');
    const profile: any = await this.withDbRetry(() => db.findOne('adminPersonalProfile', { where: { monitor_user_id: data.monitor_user_id } }), 'upsertNote.findProfile');
    await this.withDbRetry(() => db.upsert('adminPersonalNote', {
      where: { id: data.id },
      create: { ...data, profile_id: profile?.id ?? data.profile_id },
      update: { monitor_user_id: data.monitor_user_id, profile_id: profile?.id ?? data.profile_id, title: data.title, content: data.content, is_pinned: data.is_pinned, updated_at: data.updated_at },
    }), 'upsertNote');
  }

  /**
   * Two-way merge sync (no deletes).
   * - Compares records by id/unique key and updated_at; latest wins.
   * - Upserts missing records in both directions.
   * - Does NOT delete records (avoids accidental data loss).
   * - Bootstrap-safe: if one side is empty, the other side seeds it.
   */
  async syncStores(trigger: SyncTrigger = 'manual', attempt = 0) {
    if (!this.dbContext.replicaEnabled || !this.replica) {
      return { ok: false, skipped: true, reason: 'replica_not_enabled', trigger, at: new Date().toISOString() };
    }

    const started = Date.now();
    await (this.primary as any).$connect().catch(() => undefined);
    await (this.replica as any).$connect();

    const replicaDb = this.replicaDb!;
    const [primaryProfiles, replicaProfiles, primaryNotes, replicaNotes] = await Promise.all([
      this.getPrimaryDb().findMany('adminPersonalProfile'),
      replicaDb.findMany('adminPersonalProfile'),
      this.getPrimaryDb().findMany('adminPersonalNote'),
      replicaDb.findMany('adminPersonalNote'),
    ]);

    let profilesToPrimary = 0; let profilesToReplica = 0; let notesToPrimary = 0; let notesToReplica = 0; let conflicts = 0;

    const pMap = new Map<string, any>(); const rMap = new Map<string, any>();
    for (const p of primaryProfiles as any[]) pMap.set(p.monitor_user_id, p);
    for (const p of replicaProfiles as any[]) rMap.set(p.monitor_user_id, p);
    for (const key of new Set([...pMap.keys(), ...rMap.keys()])) {
      const p = pMap.get(key); const r = rMap.get(key);
      if (p && !r) { await this.upsertProfile(replicaDb, p); profilesToReplica++; continue; }
      if (!p && r) { await this.upsertProfile(this.getPrimaryDb(), r); profilesToPrimary++; continue; }
      if (p && r) {
        const pt = new Date(p.updated_at || 0).getTime(); const rt = new Date(r.updated_at || 0).getTime();
        if (pt === rt) continue; conflicts++; const winner = this.newer(p, r);
        if (winner === p) { await this.upsertProfile(replicaDb, p); profilesToReplica++; } else { await this.upsertProfile(this.getPrimaryDb(), r); profilesToPrimary++; }
      }
    }

    const pnMap = new Map<string, any>(); const rnMap = new Map<string, any>();
    for (const n of primaryNotes as any[]) pnMap.set(n.id, n);
    for (const n of replicaNotes as any[]) rnMap.set(n.id, n);
    for (const key of new Set([...pnMap.keys(), ...rnMap.keys()])) {
      const p = pnMap.get(key); const r = rnMap.get(key);
      if (p && !r) { await this.upsertNote(replicaDb, p); notesToReplica++; continue; }
      if (!p && r) { await this.upsertNote(this.getPrimaryDb(), r); notesToPrimary++; continue; }
      if (p && r) {
        const pt = new Date(p.updated_at || 0).getTime(); const rt = new Date(r.updated_at || 0).getTime();
        if (pt === rt) continue; conflicts++; const winner = this.newer(p, r);
        if (winner === p) { await this.upsertNote(replicaDb, p); notesToReplica++; } else { await this.upsertNote(this.getPrimaryDb(), r); notesToPrimary++; }
      }
    }

    const result = {
      ok: true, skipped: false, trigger, attempt, mode: 'two-way-merge-no-delete', conflictResolution: 'last-updated-wins', direction: 'bidirectional',
      primaryProvider: this.dbContext.primaryProvider, replicaProvider: this.dbContext.replicaProvider,
      primaryCounts: { profiles: primaryProfiles.length, notes: primaryNotes.length },
      replicaCounts: { profiles: replicaProfiles.length, notes: replicaNotes.length },
      profilesToPrimary, profilesToReplica, notesToPrimary, notesToReplica, conflictsResolved: conflicts,
      tookMs: Date.now() - started, at: new Date().toISOString(),
    };
    this.lastSyncResult = result;
    this.logger.log(`Admin personal DB two-way sync complete: ${JSON.stringify(result)}`);
    return result;
  }

  // Backward-compatible name
  async syncPrimaryToReplica(trigger: SyncTrigger = 'manual') {
    return this.runScheduledSync(trigger);
  }

  async syncManual(requestKey: string) {
    this.assertManualSyncAllowed(requestKey);
    return this.runScheduledSync('manual');
  }

  private async mirrorProfile(monitorUserId: string) {
    if (!this.replicaDb) return;
    try {
      const profile = await this.getPrimaryDb().findOne('adminPersonalProfile', { where: { monitor_user_id: monitorUserId } });
      if (!profile) return;
      await this.upsertProfile(this.replicaDb, profile);
    } catch (e: any) { this.logger.warn(`Admin personal replica profile mirror failed (${monitorUserId}): ${e?.message || e}`); }
  }

  private async mirrorNote(noteId: string) {
    if (!this.replicaDb) return;
    try {
      const note = await this.getPrimaryDb().findOne('adminPersonalNote', { where: { id: noteId } });
      if (!note) return; // No-delete sync/mirror policy.
      if (note.monitor_user_id) await this.mirrorProfile(note.monitor_user_id);
      await this.upsertNote(this.replicaDb, note);
    } catch (e: any) { this.logger.warn(`Admin personal replica note mirror failed (${noteId}): ${e?.message || e}`); }
  }

  private getGatewayDbPath() {
    const replicaUrl = String(this.config.get('adminPersonal.replicaDatabaseUrl') || '').trim();
    if (replicaUrl.startsWith('file:')) return replicaUrl.replace(/^file:/, '');
    const primary = String(this.config.get('adminPersonal.primaryDatabaseUrl') || this.config.get('adminPersonal.databaseUrl') || '').trim();
    if (primary.startsWith('file:')) return primary.replace(/^file:/, '');
    return './admin-personal.db';
  }

  private async gatewayReadFallback(label: string, monitorUserId?: string) {
    if (!this.gateway) throw new Error('DB gateway not configured');
    const path = this.getGatewayDbPath();
    if (label === 'getProfile' && monitorUserId) {
      const profile = await this.gateway.query<any>(path, `SELECT * FROM admin_personal_profiles WHERE monitor_user_id = ? LIMIT 1`, [monitorUserId], 'read');
      const notes = await this.gateway.query<any>(path, `SELECT * FROM admin_personal_notes WHERE monitor_user_id = ? ORDER BY is_pinned DESC, updated_at DESC LIMIT 20`, [monitorUserId], 'read');
      const p = profile?.rows?.[0] || { monitor_user_id: monitorUserId, display_name: null, bio: null, timezone: null, avatar_url: null, preferences_json: null };
      return { ...p, notes: notes?.rows || [] };
    }
    if (label === 'listNotes' && monitorUserId) {
      const notes = await this.gateway.query<any>(path, `SELECT * FROM admin_personal_notes WHERE monitor_user_id = ? ORDER BY is_pinned DESC, updated_at DESC`, [monitorUserId], 'read');
      return notes?.rows || [];
    }
    throw new Error(`Gateway fallback not implemented for ${label}`);
  }

  private async readWithFallback<T>(fn: (db: DbAdapter) => Promise<T>, label = 'read', monitorUserId?: string): Promise<T> {
    try { return await this.withDbRetry(() => fn(this.getPrimaryDb()), `primary:${label}`); }
    catch (e) {
      const replicaDb = this.replicaDb;
      if (replicaDb) {
        try {
          this.logger.warn(`Admin personal primary read failed, falling back to replica: ${(e as any)?.message || e}`);
          return await this.withDbRetry(() => fn(replicaDb), `replica:${label}`);
        } catch (e2) {
          if (this.gateway) {
            this.logger.warn(`Admin personal replica read failed, falling back to DB gateway: ${(e2 as any)?.message || e2}`);
            return await this.gatewayReadFallback(label, monitorUserId) as T;
          }
          throw e2;
        }
      }
      if (this.gateway) {
        this.logger.warn(`Admin personal primary read failed, falling back to DB gateway: ${(e as any)?.message || e}`);
        return await this.gatewayReadFallback(label, monitorUserId) as T;
      }
      throw e;
    }
  }

  async getProfile(monitorUserId: string) {
    try {
      return await this.readWithFallback(async (db) => db.upsert('adminPersonalProfile', {
        where: { monitor_user_id: monitorUserId },
        create: { monitor_user_id: monitorUserId },
        update: {},
        include: { notes: { orderBy: [{ is_pinned: 'desc' }, { updated_at: 'desc' }], take: 20 } },
      }), 'getProfile', monitorUserId);
    } catch (e) {
      if (this.gateway) return await this.gatewayReadFallback('getProfile', monitorUserId) as any;
      throw e;
    }
  }

  async updateProfile(monitorUserId: string, dto: UpsertProfileDto) {
    await this.withDbRetry(() => this.getPrimaryDb().upsert('adminPersonalProfile', { where: { monitor_user_id: monitorUserId }, create: { monitor_user_id: monitorUserId }, update: {} }), 'updateProfile.ensure');
    const profile = await this.withDbRetry(() => this.getPrimaryDb().updateOne('adminPersonalProfile', {
      where: { monitor_user_id: monitorUserId },
      data: { display_name: dto.display_name ?? undefined, bio: dto.bio ?? undefined, timezone: dto.timezone ?? undefined, avatar_url: dto.avatar_url ?? undefined, preferences_json: dto.preferences_json ?? undefined },
      include: { notes: { orderBy: [{ is_pinned: 'desc' }, { updated_at: 'desc' }], take: 20 } },
    }), 'updateProfile.update');
    await this.mirrorProfile(monitorUserId);
    return profile;
  }

  async listNotes(monitorUserId: string) {
    try {
      return await this.readWithFallback((db) => db.findMany('adminPersonalNote', { where: { monitor_user_id: monitorUserId }, orderBy: [{ is_pinned: 'desc' }, { updated_at: 'desc' }] }), 'listNotes', monitorUserId);
    } catch (e) {
      if (this.gateway) return await this.gatewayReadFallback('listNotes', monitorUserId) as any;
      throw e;
    }
  }

  async createNote(monitorUserId: string, dto: UpsertNoteDto) {
    const profile = await this.withDbRetry(() => this.getPrimaryDb().upsert('adminPersonalProfile', { where: { monitor_user_id: monitorUserId }, create: { monitor_user_id: monitorUserId }, update: {} }), 'createNote.ensureProfile');
    const note = await this.withDbRetry(() => this.getPrimaryDb().create('adminPersonalNote', { data: { monitor_user_id: monitorUserId, profile_id: profile.id, title: (dto.title || '').trim() || 'Untitled note', content: dto.content ?? null, is_pinned: !!dto.is_pinned } }), 'createNote.create');
    await this.mirrorProfile(monitorUserId);
    await this.mirrorNote(note.id);
    return note;
  }

  async updateNote(monitorUserId: string, noteId: string, dto: UpsertNoteDto) {
    const existing = await this.withDbRetry(() => this.getPrimaryDb().findFirst('adminPersonalNote', { where: { id: noteId, monitor_user_id: monitorUserId } }), 'updateNote.find');
    if (!existing) throw new NotFoundException('Personal note not found');
    const note = await this.withDbRetry(() => this.getPrimaryDb().updateOne('adminPersonalNote', { where: { id: noteId }, data: { title: dto.title !== undefined ? (dto.title.trim() || existing.title) : undefined, content: dto.content !== undefined ? dto.content : undefined, is_pinned: dto.is_pinned !== undefined ? !!dto.is_pinned : undefined } }), 'updateNote.update');
    await this.mirrorNote(note.id);
    return note;
  }

  async deleteNote(monitorUserId: string, noteId: string) {
    const existing = await this.withDbRetry(() => this.getPrimaryDb().findFirst('adminPersonalNote', { where: { id: noteId, monitor_user_id: monitorUserId } }), 'deleteNote.find');
    if (!existing) throw new NotFoundException('Personal note not found');
    await this.withDbRetry(() => this.getPrimaryDb().deleteOne('adminPersonalNote', { where: { id: noteId } }), 'deleteNote.delete');
    // No-delete mirror policy: keep replica copy (user requested no replica-only deletions).
    return { success: true };
  }
}
