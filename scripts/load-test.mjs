#!/usr/bin/env node
/**
 * Dependency-free load / soak harness.
 *
 *   node scripts/load-test.mjs \
 *     --url http://localhost:4000 \
 *     --path "/api/v1/cdn/image?src=%2Fpublic%2Fmedia%2Fimage%2Fdemo.webp&w=400" \
 *     --duration 30 --concurrency 20 \
 *     --header "authorization: Bearer <jwt>"
 *
 * Prints request count, RPS, statuses, errors and p50/p90/p95/p99/max latency.
 */
const args = process.argv.slice(2);

function option(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
}

const base = option('url', 'http://localhost:4000');
const path = option('path', '/health');
const duration = Number(option('duration', 15));
const concurrency = Number(option('concurrency', 10));
const timeout = Number(option('timeout', 10000));
const method = option('method', 'GET').toUpperCase();
const body = option('body', undefined);

const headers = {};
for (let i = 0; i < args.length; i += 1) {
  if (args[i] !== '--header') continue;
  const raw = args[i + 1] ?? '';
  const separator = raw.indexOf(':');
  if (separator > 0) headers[raw.slice(0, separator).trim()] = raw.slice(separator + 1).trim();
}

const target = new URL(path, base).toString();
const deadline = Date.now() + duration * 1000;
const latencies = [];
const statuses = new Map();
let errors = 0;

async function worker() {
  while (Date.now() < deadline) {
    const started = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(target, {
        method,
        headers,
        body,
        signal: controller.signal,
      });
      await response.arrayBuffer();
      latencies.push(performance.now() - started);
      statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1);
    } catch {
      errors += 1;
    } finally {
      clearTimeout(timer);
    }
  }
}

await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));

const sorted = [...latencies].sort((a, b) => a - b);
const percentile = (p) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
const total = latencies.length + errors;

console.log(
  JSON.stringify(
    {
      target,
      method,
      durationSeconds: duration,
      concurrency,
      requests: total,
      rps: Number((total / Math.max(1, duration)).toFixed(1)),
      errors,
      statuses: Object.fromEntries(statuses),
      latencyMs: {
        p50: Number(percentile(50).toFixed(1)),
        p90: Number(percentile(90).toFixed(1)),
        p95: Number(percentile(95).toFixed(1)),
        p99: Number(percentile(99).toFixed(1)),
        max: Number((sorted[sorted.length - 1] ?? 0).toFixed(1)),
      },
    },
    null,
    2,
  ),
);
