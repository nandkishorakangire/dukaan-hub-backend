import { HttpException, HttpStatus, Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { JobDefinition, JobRunResult, JobStatus, JobTrigger } from './jobs.types';

type Runtime = {
  def: JobDefinition;
  timer: NodeJS.Timeout | null;
  nextRunAt: string | null;
  inFlight: Promise<JobRunResult> | null;
  lastRun: JobRunResult | null;
  history: JobRunResult[];
  totalRuns: number;
  totalFailures: number;
  totalSkipped: number;
  rateWindow: Map<string, { count: number; resetAt: number }>;
};

@Injectable()
export class JobsService implements OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  private readonly jobs = new Map<string, Runtime>();

  constructor(@Optional() private readonly audit?: AuditService) {}

  onModuleDestroy() {
    for (const job of this.jobs.values()) {
      if (job.timer) clearTimeout(job.timer);
      job.timer = null;
    }
  }

  register(def: JobDefinition) {
    if (this.jobs.has(def.id)) throw new Error(`Job already registered: ${def.id}`);
    const runtime: Runtime = {
      def: { ...def },
      timer: null,
      nextRunAt: null,
      inFlight: null,
      lastRun: null,
      history: [],
      totalRuns: 0,
      totalFailures: 0,
      totalSkipped: 0,
      rateWindow: new Map(),
    };
    this.jobs.set(def.id, runtime);
    this.schedule(runtime);
    this.logger.log(`Job registered: ${def.id} (${def.scheduleType})`);
    return this.getStatus(def.id);
  }

  listStatuses(): JobStatus[] {
    return [...this.jobs.values()].map((r) => this.toStatus(r));
  }

  getStatus(id: string): JobStatus {
    const r = this.jobs.get(id);
    if (!r) throw new HttpException(`Job not found: ${id}`, HttpStatus.NOT_FOUND);
    return this.toStatus(r);
  }

  updateConfig(id: string, patch: Partial<Pick<JobDefinition, 'enabled' | 'dailyHour' | 'dailyMinute' | 'intervalMinutes' | 'timeoutMs' | 'maxRetries' | 'retryDelayMs' | 'rateLimitPerMinute' | 'scheduleType'>>) {
    const r = this.jobs.get(id);
    if (!r) throw new HttpException(`Job not found: ${id}`, HttpStatus.NOT_FOUND);
    if (patch.enabled !== undefined) r.def.enabled = !!patch.enabled;
    if (patch.scheduleType) r.def.scheduleType = patch.scheduleType;
    if (patch.dailyHour !== undefined) r.def.dailyHour = Math.min(23, Math.max(0, Number(patch.dailyHour)));
    if (patch.dailyMinute !== undefined) r.def.dailyMinute = Math.min(59, Math.max(0, Number(patch.dailyMinute)));
    if (patch.intervalMinutes !== undefined) r.def.intervalMinutes = Math.max(0, Number(patch.intervalMinutes));
    if (patch.timeoutMs !== undefined) r.def.timeoutMs = Math.max(1000, Number(patch.timeoutMs));
    if (patch.maxRetries !== undefined) r.def.maxRetries = Math.max(0, Number(patch.maxRetries));
    if (patch.retryDelayMs !== undefined) r.def.retryDelayMs = Math.max(250, Number(patch.retryDelayMs));
    if (patch.rateLimitPerMinute !== undefined) r.def.rateLimitPerMinute = Math.max(1, Number(patch.rateLimitPerMinute));
    this.schedule(r);
    return this.toStatus(r);
  }

  async runManual(id: string, requestKey: string) {
    const r = this.jobs.get(id);
    if (!r) throw new HttpException(`Job not found: ${id}`, HttpStatus.NOT_FOUND);
    this.assertRateLimit(r, requestKey);
    return this.run(r, 'manual');
  }

  async trigger(id: string, trigger: JobTrigger = 'api') {
    const r = this.jobs.get(id);
    if (!r) throw new HttpException(`Job not found: ${id}`, HttpStatus.NOT_FOUND);
    return this.run(r, trigger);
  }

  private toStatus(r: Runtime): JobStatus {
    return {
      id: r.def.id,
      name: r.def.name,
      description: r.def.description,
      enabled: r.def.enabled,
      scheduleType: r.def.scheduleType,
      dailyAt: r.def.scheduleType === 'daily' ? `${this.pad2(r.def.dailyHour ?? 0)}:${this.pad2(r.def.dailyMinute ?? 0)}` : null,
      intervalMinutes: r.def.scheduleType === 'interval' ? (r.def.intervalMinutes ?? null) : (r.def.intervalMinutes ?? null),
      timeoutMs: r.def.timeoutMs,
      maxRetries: r.def.maxRetries,
      retryDelayMs: r.def.retryDelayMs,
      rateLimitPerMinute: r.def.rateLimitPerMinute,
      nextRunAt: r.nextRunAt,
      inFlight: !!r.inFlight,
      lastRun: r.lastRun,
      history: r.history.slice(0, 20),
      totalRuns: r.totalRuns,
      totalFailures: r.totalFailures,
      totalSkipped: r.totalSkipped,
    };
  }

  private pad2(n: number) { return String(n).padStart(2, '0'); }

  private schedule(r: Runtime) {
    if (r.timer) clearTimeout(r.timer);
    r.timer = null;
    r.nextRunAt = null;
    if (!r.def.enabled) return;

    if (r.def.scheduleType === 'daily') {
      const now = new Date();
      const next = new Date(now);
      next.setHours(r.def.dailyHour ?? 0, r.def.dailyMinute ?? 0, 0, 0);
      if (next <= now) next.setDate(next.getDate() + 1);
      r.nextRunAt = next.toISOString();
      const ms = Math.max(1000, next.getTime() - now.getTime());
      r.timer = setTimeout(() => { void this.run(r, 'daily').finally(() => this.schedule(r)); }, ms);
      (r.timer as any).unref?.();
      return;
    }

    if (r.def.scheduleType === 'interval') {
      const minutes = Math.max(0, Number(r.def.intervalMinutes ?? 0));
      if (minutes <= 0) return;
      const ms = minutes * 60 * 1000;
      r.nextRunAt = new Date(Date.now() + ms).toISOString();
      r.timer = setTimeout(() => { void this.run(r, 'interval').finally(() => this.schedule(r)); }, ms);
      (r.timer as any).unref?.();
    }
  }

  private assertRateLimit(r: Runtime, key: string) {
    const limit = Math.max(1, Number(r.def.rateLimitPerMinute ?? 6));
    const now = Date.now();
    const windowMs = 60_000;
    const cur = r.rateWindow.get(key);
    if (!cur || cur.resetAt <= now) { r.rateWindow.set(key, { count: 1, resetAt: now + windowMs }); return; }
    if (cur.count >= limit) throw new HttpException(`Rate limit exceeded for job ${r.def.id} (${limit}/minute)`, HttpStatus.TOO_MANY_REQUESTS);
    cur.count += 1;
  }

  private async withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    let t: NodeJS.Timeout | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => { t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms); (t as any).unref?.(); }),
      ]);
    } finally {
      if (t) clearTimeout(t);
    }
  }

  private pushHistory(r: Runtime, result: JobRunResult) {
    r.lastRun = result;
    r.history.unshift(result);
    if (r.history.length > 50) r.history.length = 50;
  }

  private async recordAudit(r: Runtime, result: JobRunResult): Promise<void> {
    if (!this.audit) return;
    const action = result.skipped ? 'job.run.skipped' : result.ok ? 'job.run.success' : 'job.run.failure';
    const data: any = (result as any).data;
    const details: Record<string, unknown> = {
      trigger: result.trigger,
      ok: result.ok,
      skipped: !!result.skipped,
      took_ms: result.tookMs,
    };
    if (result.attempt !== undefined) details.attempt = result.attempt;
    if (result.reason) details.reason = result.reason;
    if (result.error) details.error = String(result.error).slice(0, 500);
    if (data !== undefined) {
      details.data_type = Array.isArray(data) ? 'array' : typeof data;
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        details.data_keys = Object.keys(data).slice(0, 50);
      }
    }
    await this.audit
      .log({
        actorType: 'system',
        source: result.trigger,
        action,
        entityType: 'job',
        entityId: r.def.id,
        details: details as any,
      })
      .catch(() => undefined);
  }

  private async run(r: Runtime, trigger: JobTrigger): Promise<JobRunResult> {
    if (r.inFlight) return r.inFlight;
    // Manual runs are explicit; scheduled/automatic triggers respect the enabled flag.
    if (!r.def.enabled && trigger !== 'manual') {
      const skipped: JobRunResult = { ok: false, skipped: true, reason: 'disabled', trigger, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), tookMs: 0 };
      this.pushHistory(r, skipped); r.totalSkipped++; await this.recordAudit(r, skipped); return skipped;
    }

    r.inFlight = (async () => {
      const started = Date.now();
      let lastErr: any = null;
      for (let attempt = 0; attempt <= Math.max(0, r.def.maxRetries); attempt++) {
        try {
          const data = await this.withTimeout(r.def.run({ trigger, attempt }), Math.max(1000, r.def.timeoutMs), `Job ${r.def.id}`);
          const result: JobRunResult = { ok: true, trigger, startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(), tookMs: Date.now() - started, attempt, data };
          this.pushHistory(r, result); r.totalRuns++; await this.recordAudit(r, result); return result;
        } catch (e: any) {
          lastErr = e;
          if (attempt < Math.max(0, r.def.maxRetries)) {
            this.logger.warn(`Job ${r.def.id} attempt ${attempt + 1} failed (${trigger}), retrying: ${e?.message || e}`);
            await new Promise((res) => setTimeout(res, Math.max(250, r.def.retryDelayMs) * (attempt + 1)));
          }
        }
      }
      const result: JobRunResult = { ok: false, trigger, startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(), tookMs: Date.now() - started, error: lastErr?.message || String(lastErr) };
      this.pushHistory(r, result); r.totalRuns++; r.totalFailures++; this.logger.warn(`Job ${r.def.id} failed (${trigger}): ${result.error}`); await this.recordAudit(r, result); return result;
    })().finally(() => { r.inFlight = null; });

    return r.inFlight;
  }
}
