import { Counter, Gauge, register } from 'prom-client';

/**
 * CDN metrics on the shared prom-client registry.
 *
 * Registration is guarded because tests (and hot reload) can import this module
 * more than once in one process; prom-client throws on duplicate names.
 */
function counter(name: string, help: string) {
  const existing = register.getSingleMetric(name);
  return (existing as Counter) ?? new Counter({ name, help, registers: [register] });
}

function gauge(name: string, help: string) {
  const existing = register.getSingleMetric(name);
  return (existing as Gauge) ?? new Gauge({ name, help, registers: [register] });
}

export const cdnMetrics = {
  requests: counter('cdn_requests_total', 'Image CDN requests.'),
  hits: counter('cdn_cache_hits_total', 'Image CDN cache hits.'),
  misses: counter('cdn_cache_misses_total', 'Image CDN cache misses.'),
  errors: counter('cdn_errors_total', 'Image CDN errors.'),
  bytes: counter('cdn_bytes_served_total', 'Bytes served by the image CDN.'),
  transformQueue: gauge('cdn_transform_queue', 'Transforms waiting for a sharp slot.'),
  activeTransforms: gauge('cdn_active_transforms', 'Transforms holding a sharp slot.'),
  openCircuits: gauge('cdn_upstream_circuits_open', 'Upstream hosts with an open circuit.'),
};
