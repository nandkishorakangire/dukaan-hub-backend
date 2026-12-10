export type JobTrigger = 'startup' | 'manual' | 'daily' | 'interval' | 'watcher' | 'api';

export interface JobRunResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  trigger: JobTrigger;
  startedAt: string;
  finishedAt: string;
  tookMs: number;
  attempt?: number;
  error?: string;
  data?: any;
}

export interface JobDefinition {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  scheduleType: 'daily' | 'interval' | 'manual';
  dailyHour?: number;
  dailyMinute?: number;
  intervalMinutes?: number;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
  rateLimitPerMinute: number;
  run: (ctx: { trigger: JobTrigger; attempt: number }) => Promise<any>;
}

export interface JobStatus {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  scheduleType: 'daily' | 'interval' | 'manual';
  dailyAt?: string | null;
  intervalMinutes?: number | null;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
  rateLimitPerMinute: number;
  nextRunAt: string | null;
  inFlight: boolean;
  lastRun: JobRunResult | null;
  history: JobRunResult[];
  totalRuns: number;
  totalFailures: number;
  totalSkipped: number;
}
