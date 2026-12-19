import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { logs, SeverityNumber } from '@opentelemetry/api-logs';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';

const logger = new Logger('Telemetry');

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

function numberEnv(name: string, fallback: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const serviceName = env('OTEL_SERVICE_NAME') ?? 'dukaanhub-backend';
const environment =
  env('SENTRY_ENVIRONMENT') ?? env('VERCEL_ENV') ?? env('NODE_ENV') ?? 'development';
const release = env('SENTRY_RELEASE') ?? env('VERCEL_GIT_COMMIT_SHA') ?? env('GIT_COMMIT_SHA');

let otelSdk: NodeSDK | null = null;
let initialized = false;

/**
 * Error tracking.
 *
 * Sentry and GlitchTip speak the same DSN/protocol, so either can be used by
 * pointing SENTRY_DSN (or GLITCHTIP_DSN) at the project DSN.
 */
function initErrorTracking(): void {
  const dsn = env('SENTRY_DSN') ?? env('GLITCHTIP_DSN');
  if (!dsn) return;

  Sentry.init({
    dsn,
    environment,
    release,
    // Errors are always sent; performance traces are opt-in to control cost.
    tracesSampleRate: numberEnv('SENTRY_TRACES_SAMPLE_RATE', 0),
    // Our own OpenTelemetry SDK owns tracing; do not register a second provider.
    enableOpenTelemetrySetup: false,
    maxBreadcrumbs: numberEnv('SENTRY_MAX_BREADCRUMBS', 100),
  });

  logger.log(
    `Error tracking enabled (${env('SENTRY_DSN') ? 'Sentry' : 'GlitchTip'}, env=${environment}${release ? `, release=${release}` : ''})`,
  );
}

/**
 * APM / logs / metrics over OTLP.
 *
 * Works with the Grafana stack (Tempo/Loki/Prometheus via an OTLP collector),
 * SigNoz, OpenObserve, Uptrace, or Datadog's OTLP intake. Disabled unless
 * configured, so local development stays quiet.
 */
function initOpenTelemetry(): void {
  const enabled =
    env('OTEL_ENABLED') === 'true' ||
    !!env('OTEL_EXPORTER_OTLP_ENDPOINT') ||
    !!env('OTEL_TRACES_EXPORTER') ||
    !!env('OTEL_METRICS_EXPORTER') ||
    !!env('OTEL_LOGS_EXPORTER');
  if (!enabled) return;

  try {
    otelSdk = new NodeSDK({
      resource: defaultResource().merge(
        resourceFromAttributes({
          'service.name': serviceName,
          'deployment.environment.name': environment,
          ...(release ? { 'service.version': release } : {}),
        }),
      ),
      traceExporter: new OTLPTraceExporter(),
      metricReaders: [
        new PeriodicExportingMetricReader({
          exporter: new OTLPMetricExporter(),
          exportIntervalMillis: numberEnv('OTEL_METRIC_EXPORT_INTERVAL', 15000),
        }),
      ],
      logRecordProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })],
      instrumentations: [
        getNodeAutoInstrumentations({
          // Filesystem/dns hooks are noisy and rarely useful for this API.
          '@opentelemetry/instrumentation-fs': { enabled: false },
          '@opentelemetry/instrumentation-dns': { enabled: false },
        }),
      ],
    });
    otelSdk.start();
    logger.log(`OpenTelemetry enabled (service=${serviceName}, env=${environment})`);
  } catch (error) {
    otelSdk = null;
    logger.warn(`OpenTelemetry could not start: ${(error as Error)?.message || error}`);
  }
}

/** Must run before Nest (and the modules it instruments) is imported. */
export function initTelemetry(): void {
  if (initialized) return;
  initialized = true;
  initErrorTracking();
  initOpenTelemetry();
}

/**
 * Reports an error to the configured error tracker and the active OTel span.
 * Safe to call when nothing is configured (no-op).
 */
export function captureException(
  error: unknown,
  context: Record<string, unknown> = {},
): void {
  const normalized =
    error instanceof Error
      ? error
      : new Error(typeof error === 'string' ? error : `Non-error thrown: ${String(error)}`);

  const span = trace.getActiveSpan();
  if (span) {
    span.recordException(normalized);
    span.setStatus({ code: SpanStatusCode.ERROR, message: normalized.message });
    for (const [key, value] of Object.entries(context)) {
      if (value === undefined || value === null) continue;
      span.setAttribute(`app.${key}`, String(value));
    }
  }

  Sentry.captureException(normalized, { extra: context });
  // Serverless runtimes may freeze right after the response, so flush
  // best-effort instead of relying on the process exit hook.
  void Sentry.flush(2000);
}

/** Attaches the signed-in user to error reports (id only, no PII). */
export function setTelemetryUser(user: { id?: string | null } | null): void {
  Sentry.setUser(user?.id ? { id: String(user.id) } : null);
}

/**
 * Emits a structured log record to the OpenTelemetry logs pipeline (Loki,
 * Datadog, OpenSearch, ...). No-op when OTel is not configured.
 */
export function emitTelemetryLog(
  severity: 'warn' | 'error',
  body: string,
  attributes: Record<string, unknown> = {},
): void {
  try {
    logs.getLogger(serviceName).emit({
      severityNumber: severity === 'error' ? SeverityNumber.ERROR : SeverityNumber.WARN,
      severityText: severity.toUpperCase(),
      body,
      attributes: attributes as Record<string, string | number | boolean>,
    });
  } catch {
    // Logging must never break request handling.
  }
}

/** Flushes buffered telemetry; call before the process exits. */
export async function shutdownTelemetry(): Promise<void> {
  await Promise.allSettled([Sentry.close(2000), otelSdk?.shutdown()]);
  otelSdk = null;
}
