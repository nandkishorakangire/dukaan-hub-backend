/**
 * Entry-point side effect: initialise error tracking and OpenTelemetry before
 * Nest or any instrumented dependency is imported.
 *
 * Keep this as the first import of `main.ts`.
 */
import { initTelemetry } from './telemetry';

initTelemetry();
