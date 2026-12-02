import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export type TestRunState = 'idle' | 'running' | 'passed' | 'failed' | 'error';
export type TestCaseState = 'passed' | 'failed' | 'skipped' | 'pending' | 'todo';

export interface TestCaseResult {
  suite: string;
  name: string;
  state: TestCaseState;
  durationMs: number;
  failureMessages: string[];
}

export interface TestSuiteResult {
  name: string;
  state: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  tests: TestCaseResult[];
}

export interface TestRunSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  suites: number;
  suitesFailed: number;
}

export interface AutomatedTestSnapshot {
  id: string | null;
  state: TestRunState;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  projectPath: string;
  command: string;
  error: string | null;
  output: string;
  summary: TestRunSummary;
  suites: TestSuiteResult[];
}

interface JestAssertionResult {
  ancestorTitles?: unknown;
  fullName?: unknown;
  title?: unknown;
  status?: unknown;
  duration?: unknown;
  failureMessages?: unknown;
}

interface JestTestResult {
  name?: unknown;
  status?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  assertionResults?: unknown;
}

interface JestJsonReport {
  numTotalTests?: unknown;
  numPassedTests?: unknown;
  numFailedTests?: unknown;
  numPendingTests?: unknown;
  numTodoTests?: unknown;
  numTotalTestSuites?: unknown;
  numFailedTestSuites?: unknown;
  testResults?: unknown;
}

export interface ParseMeta {
  id: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  projectPath: string;
  command: string;
  output: string;
}

const MAX_OUTPUT_CHARS = 6000;

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function number(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function tail(value: string): string {
  return value.length > MAX_OUTPUT_CHARS ? value.slice(-MAX_OUTPUT_CHARS) : value;
}

function appendOutput(current: string, chunk: string): string {
  return tail(`${current}${chunk}`);
}

function asTestCaseState(value: unknown): TestCaseState {
  if (value === 'passed' || value === 'failed' || value === 'skipped' || value === 'todo') {
    return value;
  }
  return 'pending';
}

/** Convert a Jest --json report into the dashboard's stable result shape. */
export function parseJestReport(raw: unknown, meta: ParseMeta): AutomatedTestSnapshot {
  const report = (raw && typeof raw === 'object' ? raw : {}) as JestJsonReport;
  const rawSuites = Array.isArray(report.testResults) ? report.testResults : [];

  const suites: TestSuiteResult[] = rawSuites.map((entry) => {
    const suite = (entry && typeof entry === 'object' ? entry : {}) as JestTestResult;
    const rawTests = Array.isArray(suite.assertionResults) ? suite.assertionResults : [];
    const tests: TestCaseResult[] = rawTests.map((item) => {
      const assertion = (item && typeof item === 'object' ? item : {}) as JestAssertionResult;
      const ancestors = Array.isArray(assertion.ancestorTitles)
        ? assertion.ancestorTitles.filter((title): title is string => typeof title === 'string')
        : [];
      const failures = Array.isArray(assertion.failureMessages)
        ? assertion.failureMessages.filter(
            (message): message is string => typeof message === 'string',
          )
        : [];
      return {
        suite:
          text(assertion.fullName) ||
          [...ancestors, text(assertion.title)].filter(Boolean).join(' › '),
        name: text(assertion.title) || text(assertion.fullName) || 'Unnamed test',
        state: asTestCaseState(assertion.status),
        durationMs: number(assertion.duration),
        failureMessages: failures,
      };
    });

    const state =
      suite.status === 'skipped'
        ? 'skipped'
        : tests.some((test) => test.state === 'failed')
          ? 'failed'
          : 'passed';
    return {
      name: text(suite.name) || 'Unknown suite',
      state,
      durationMs: Math.max(0, number(suite.endTime) - number(suite.startTime)),
      tests,
    };
  });

  const allTests = suites.flatMap((suite) => suite.tests);
  const passed = allTests.filter((test) => test.state === 'passed').length;
  const failed = allTests.filter((test) => test.state === 'failed').length;
  const skipped = allTests.filter(
    (test) => test.state !== 'passed' && test.state !== 'failed',
  ).length;
  const suitesFailed = suites.filter((suite) => suite.state === 'failed').length;

  return {
    id: meta.id,
    state: suites.length === 0 ? 'error' : failed > 0 ? 'failed' : 'passed',
    startedAt: meta.startedAt,
    finishedAt: meta.finishedAt,
    durationMs: meta.durationMs,
    projectPath: meta.projectPath,
    command: meta.command,
    error: suites.length === 0 ? 'Jest reported no test suites.' : null,
    output: meta.output,
    summary: {
      total: number(report.numTotalTests, allTests.length),
      passed: number(report.numPassedTests, passed),
      failed: number(report.numFailedTests, failed),
      skipped,
      suites: number(report.numTotalTestSuites, suites.length),
      suitesFailed: number(report.numFailedTestSuites, suitesFailed),
    },
    suites,
  };
}

/**
 * Runs the companion frontend's Jest suite through a fixed command and exposes
 * the parsed report to the /monitor dashboard. Endpoints are intentionally
 * public like the other monitoring endpoints; no user-supplied path, command
 * or shell is ever accepted.
 */
@Injectable()
export class AutomatedTestingService {
  private readonly logger = new Logger(AutomatedTestingService.name);
  private readonly projectPath: string;
  private readonly timeoutMs: number;
  private current: AutomatedTestSnapshot;

  constructor(config: ConfigService) {
    this.projectPath = config.get<string>('automatedTesting.projectPath') ?? '';
    this.timeoutMs = config.get<number>('automatedTesting.timeoutMs') ?? 180_000;
    this.current = this.emptySnapshot();
  }

  getStatus(): AutomatedTestSnapshot {
    return this.current;
  }

  getResults(): AutomatedTestSnapshot {
    return this.current;
  }

  start(): AutomatedTestSnapshot {
    if (this.current.state === 'running') return this.current;

    const id = randomUUID();
    const startedAt = new Date().toISOString();
    const outputFile = join(tmpdir(), `dukaanhub-jest-${id}.json`);
    const command = `npm test -- --ci --runInBand --json --outputFile=${basename(outputFile)}`;

    this.current = {
      ...this.emptySnapshot(),
      id,
      state: 'running',
      startedAt,
      projectPath: this.projectPath,
      command,
    };

    void this.execute(id, outputFile, startedAt);
    return this.current;
  }

  private emptySnapshot(): AutomatedTestSnapshot {
    return {
      id: null,
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      projectPath: this.projectPath,
      command: '',
      error: null,
      output: '',
      summary: { total: 0, passed: 0, failed: 0, skipped: 0, suites: 0, suitesFailed: 0 },
      suites: [],
    };
  }

  private async execute(id: string, outputFile: string, startedAt: string): Promise<void> {
    let output = '';
    let timedOut = false;
    const finishedAt = () => new Date().toISOString();
    const durationMs = () => Math.max(0, Date.now() - Date.parse(startedAt));

    try {
      if (!this.projectPath || !existsSync(join(this.projectPath, 'package.json'))) {
        throw new Error(
          `Frontend project not found at "${this.projectPath || '(unset)'}". Set AUTOMATED_TEST_PROJECT_PATH to the DukaanHub app directory.`,
        );
      }

      const child = spawn(
        process.platform === 'win32' ? 'npm.cmd' : 'npm',
        ['test', '--', '--ci', '--runInBand', '--json', `--outputFile=${outputFile}`],
        {
          cwd: this.projectPath,
          shell: false,
          windowsHide: true,
          env: { ...process.env, CI: 'true' },
        },
      );

      child.stdout?.on('data', (chunk: Buffer) => {
        output = appendOutput(output, chunk.toString());
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        output = appendOutput(output, chunk.toString());
      });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, this.timeoutMs);

      const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
        child.once('error', rejectExit);
        child.once('close', (code) => resolveExit(code));
      });
      clearTimeout(timer);

      if (timedOut) {
        throw new Error(`Test run timed out after ${this.timeoutMs} ms.`);
      }
      if (!existsSync(outputFile)) {
        throw new Error(
          `Jest exited with code ${exitCode ?? 'unknown'} without writing results. ${tail(output)}`.trim(),
        );
      }

      const raw = JSON.parse(readFileSync(outputFile, 'utf8')) as unknown;
      this.current = parseJestReport(raw, {
        id,
        startedAt,
        finishedAt: finishedAt(),
        durationMs: durationMs(),
        projectPath: this.projectPath,
        command: `npm test -- --ci --runInBand --json`,
        output: tail(output),
      });
      this.logger.log(
        `Automated test run ${id}: ${this.current.summary.passed} passed, ${this.current.summary.failed} failed.`,
      );
    } catch (error) {
      this.current = {
        ...this.emptySnapshot(),
        id,
        state: 'error',
        startedAt,
        finishedAt: finishedAt(),
        durationMs: durationMs(),
        projectPath: this.projectPath,
        command: `npm test -- --ci --runInBand --json`,
        output: tail(output),
        error: error instanceof Error ? error.message : 'Unable to run automated tests.',
      };
      this.logger.warn(`Automated test run ${id} failed: ${this.current.error}`);
    } finally {
      try {
        rmSync(outputFile, { force: true });
      } catch {
        // Best-effort cleanup of the temporary Jest report.
      }
    }
  }
}
