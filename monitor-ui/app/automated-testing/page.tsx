'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  formatClock,
  formatDuration,
  formatNumber,
  Icon,
  Panel,
  StatCard,
  type Tone,
} from '../components/ui';
import { monitorFetch } from '../lib/monitor-auth';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
const API = `${API_BASE}/api/v1`;
const POLL_INTERVAL_MS = 2000;

type TestRunState = 'idle' | 'running' | 'passed' | 'failed' | 'error';
type TestCaseState = 'passed' | 'failed' | 'skipped' | 'pending' | 'todo';
type ResultFilter = 'all' | 'passed' | 'failed' | 'skipped';

interface TestCaseResult {
  suite: string;
  name: string;
  state: TestCaseState;
  durationMs: number;
  failureMessages: string[];
}

interface TestSuiteResult {
  name: string;
  state: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  tests: TestCaseResult[];
}

interface TestRunSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  suites: number;
  suitesFailed: number;
}

interface TestRunSnapshot {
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

const EMPTY_SNAPSHOT: TestRunSnapshot = {
  id: null,
  state: 'idle',
  startedAt: null,
  finishedAt: null,
  durationMs: null,
  projectPath: '',
  command: '',
  error: null,
  output: '',
  summary: { total: 0, passed: 0, failed: 0, skipped: 0, suites: 0, suitesFailed: 0 },
  suites: [],
};

const STATE_LABELS: Record<TestRunState, string> = {
  idle: 'No runs yet',
  running: 'Running tests',
  passed: 'All tests passed',
  failed: 'Tests failed',
  error: 'Runner error',
};

function stateTone(state: TestRunState | TestCaseState): Tone {
  if (state === 'passed') return 'good';
  if (state === 'failed' || state === 'error') return 'bad';
  if (state === 'running') return 'info';
  if (state === 'skipped' || state === 'pending' || state === 'todo') return 'warn';
  return 'neutral';
}

function matchesFilter(state: TestCaseState, filter: ResultFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'skipped') return state !== 'passed' && state !== 'failed';
  return state === filter;
}

export default function AutomatedTestingPage() {
  const [snapshot, setSnapshot] = useState<TestRunSnapshot>(EMPTY_SNAPSHOT);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await monitorFetch(`/monitor/automated-testing/results`, {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Results endpoint returned ${response.status}`);
      setSnapshot((await response.json()) as TestRunSnapshot);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load test results');
    } finally {
      setLoading(false);
    }
  }, []);

  const run = useCallback(async () => {
    setActionBusy(true);
    try {
      const response = await monitorFetch(`/monitor/automated-testing/run`, {
        method: 'POST',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Run endpoint returned ${response.status}`);
      setSnapshot((await response.json()) as TestRunSnapshot);
      setError(null);
      setExpanded(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start a test run');
    } finally {
      setActionBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (snapshot.state !== 'running') return;
    const timer = window.setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [snapshot.state, load]);

  const counts = useMemo(() => {
    const all = snapshot.suites.flatMap((suite) => suite.tests);
    return {
      all: all.length,
      passed: all.filter((test) => test.state === 'passed').length,
      failed: all.filter((test) => test.state === 'failed').length,
      skipped: all.filter((test) => test.state !== 'passed' && test.state !== 'failed').length,
    };
  }, [snapshot.suites]);

  const summary = snapshot.summary;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="test" size={22} />
          </span>
          <div>
            <h1>
              DukaanHub <span>Automated Testing</span>
            </h1>
            <p>Run the frontend Jest suite and inspect every test result</p>
          </div>
        </div>

        <div className="topbar-right">
          <span className={`live-pill tone-${stateTone(snapshot.state)}`}>
            <span className="live-dot" />
            {STATE_LABELS[snapshot.state]}
          </span>
          <div className="updated">
            <span>
              {snapshot.finishedAt
                ? `Finished ${formatClock(snapshot.finishedAt)}`
                : snapshot.startedAt
                  ? `Started ${formatClock(snapshot.startedAt)}`
                  : 'Waiting for a run…'}
            </span>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => void load()}
              disabled={loading}
              aria-label="Refresh results"
            >
              <Icon name="refresh" size={16} />
              <span>{loading ? 'Loading' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              className="run-btn"
              onClick={() => void run()}
              disabled={actionBusy || snapshot.state === 'running'}
            >
              <Icon name="play" size={15} />
              <span>{snapshot.state === 'running' ? 'Running…' : 'Run tests'}</span>
            </button>
          </div>
        </div>
      </header>

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span>
            <strong>Request issue:</strong> {error}. Results refresh automatically while a run is
            active.
          </span>
        </div>
      ) : null}

      {snapshot.error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span>
            <strong>Test run error:</strong> {snapshot.error}
          </span>
        </div>
      ) : null}

      {snapshot.state === 'idle' ? (
        <div className="banner banner-info">
          <Icon name="test" size={18} />
          <span>
            No automated test run has been recorded yet. Click <strong>Run tests</strong> to execute
            the frontend Jest suite.
          </span>
        </div>
      ) : null}

      <section className="stat-grid" aria-label="Test run summary">
        <StatCard
          label="Suites"
          value={formatNumber(summary.suites)}
          sub={`${summary.suitesFailed} failed`}
          tone={summary.suitesFailed ? 'bad' : 'info'}
          icon="server"
        />
        <StatCard
          label="Total tests"
          value={formatNumber(summary.total)}
          sub={snapshot.id ?? 'Awaiting run'}
          tone="info"
          icon="test"
        />
        <StatCard
          label="Passed"
          value={formatNumber(summary.passed)}
          sub="Successful assertions"
          tone="good"
          icon="check"
        />
        <StatCard
          label="Failed"
          value={formatNumber(summary.failed)}
          sub="Needs attention"
          tone={summary.failed ? 'bad' : 'good'}
          icon="x"
        />
        <StatCard
          label="Skipped"
          value={formatNumber(summary.skipped)}
          sub="Pending / todo"
          tone="warn"
          icon="skip"
        />
        <StatCard
          label="Duration"
          value={formatDuration(snapshot.durationMs)}
          sub="Wall clock time"
          tone="info"
          icon="clock"
        />
      </section>

      <Panel
        title="Run details"
        subtitle="Command, project and timing for the latest run"
        action={
          <span className={`chip tone-${stateTone(snapshot.state)}`}>
            <Icon name="activity" size={14} /> {snapshot.state}
          </span>
        }
      >
        <div className="panel-body kv-list">
          <div className="kv">
            <span>Project path</span>
            <strong className="mono">{snapshot.projectPath || '—'}</strong>
          </div>
          <div className="kv">
            <span>Command</span>
            <strong className="mono">{snapshot.command || '—'}</strong>
          </div>
          <div className="kv">
            <span>Started</span>
            <strong>{snapshot.startedAt ? formatClock(snapshot.startedAt) : '—'}</strong>
          </div>
          <div className="kv">
            <span>Finished</span>
            <strong>{snapshot.finishedAt ? formatClock(snapshot.finishedAt) : '—'}</strong>
          </div>
          {snapshot.output ? (
            <div className="output-block">
              <span className="sub-title">Runner output (tail)</span>
              <pre className="metrics-output">{snapshot.output}</pre>
            </div>
          ) : null}
        </div>
      </Panel>

      <Panel
        title="Detailed results"
        subtitle={`${counts.all} tests across ${snapshot.suites.length} suites`}
        action={
          <span className="chip">
            <Icon name="pulse" size={14} /> Polling every {POLL_INTERVAL_MS / 1000}s while running
          </span>
        }
      >
        <div className="panel-body">
          <div className="filter-row" role="group" aria-label="Filter test results">
            {(['all', 'passed', 'failed', 'skipped'] as ResultFilter[]).map((option) => (
              <button
                type="button"
                key={option}
                className={`filter-chip ${filter === option ? 'active' : ''}`}
                onClick={() => setFilter(option)}
                aria-pressed={filter === option}
              >
                <span>{option[0].toUpperCase() + option.slice(1)}</span>
                <strong>{counts[option]}</strong>
              </button>
            ))}
          </div>

          {snapshot.suites.length === 0 ? (
            <p className="empty">
              No detailed results yet. Run the suite to see each test, duration and failure message.
            </p>
          ) : (
            <div className="suite-list">
              {snapshot.suites.map((suite, suiteIndex) => {
                const tests = suite.tests.filter((test) => matchesFilter(test.state, filter));
                if (!tests.length) return null;
                const suiteKey = `${suite.name}:${suiteIndex}`;
                return (
                  <article className="suite-card" key={suiteKey}>
                    <header className="suite-head">
                      <div className="suite-title">
                        <span className={`status-badge ${suite.state}`}>{suite.state}</span>
                        <strong title={suite.name}>{suite.name}</strong>
                      </div>
                      <span className="muted">
                        {tests.length} shown · {formatDuration(suite.durationMs)}
                      </span>
                    </header>
                    <div className="test-list">
                      {tests.map((test, testIndex) => {
                        const key = `${suiteKey}:${testIndex}`;
                        const isExpanded = expanded === key;
                        return (
                          <div className={`test-item ${test.state}`} key={key}>
                            <button
                              type="button"
                              className="test-row"
                              onClick={() => setExpanded(isExpanded ? null : key)}
                              aria-expanded={isExpanded}
                            >
                              <span className={`status-dot ${test.state}`} />
                              <span className="test-name">{test.name}</span>
                              <span className="test-path" title={test.suite}>
                                {test.suite}
                              </span>
                              <span className="muted mono">{test.durationMs} ms</span>
                              <span className={`chevron ${isExpanded ? 'open' : ''}`}>
                                <Icon name="chevron" size={14} />
                              </span>
                            </button>
                            {isExpanded ? (
                              <div className="test-detail">
                                <div className="kv">
                                  <span>Full name</span>
                                  <strong>{test.suite}</strong>
                                </div>
                                <div className="kv">
                                  <span>Status</span>
                                  <strong className={`status-text ${test.state}`}>
                                    {test.state}
                                  </strong>
                                </div>
                                {test.failureMessages.length ? (
                                  <pre className="failure-output">
                                    {test.failureMessages.join('\n\n')}
                                  </pre>
                                ) : (
                                  <p className="empty">No failure output recorded for this test.</p>
                                )}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </Panel>

      <footer className="footer">
        <span>DukaanHub automated testing · public monitor endpoints</span>
        <span>
          Endpoints: <code>GET /api/v1/monitor/automated-testing/results</code> ·{' '}
          <code>POST /api/v1/monitor/automated-testing/run</code>
        </span>
      </footer>
    </main>
  );
}
