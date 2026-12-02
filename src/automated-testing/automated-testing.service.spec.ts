import { parseJestReport, type ParseMeta } from './automated-testing.service';

const meta: ParseMeta = {
  id: 'run-1',
  startedAt: '2026-01-01T10:00:00.000Z',
  finishedAt: '2026-01-01T10:00:05.000Z',
  durationMs: 5000,
  projectPath: '/apps/DukaanHub',
  command: 'npm test -- --ci --runInBand --json',
  output: '',
};

describe('parseJestReport', () => {
  it('maps suites and assertions into detailed results', () => {
    const report = parseJestReport(
      {
        numTotalTests: 2,
        numPassedTests: 1,
        numFailedTests: 1,
        numPendingTests: 0,
        numTodoTests: 0,
        numTotalTestSuites: 1,
        numFailedTestSuites: 1,
        testResults: [
          {
            name: '__tests__/lib/api-test.ts',
            status: 'failed',
            startTime: 1000,
            endTime: 4000,
            assertionResults: [
              {
                ancestorTitles: ['api'],
                title: 'builds query strings',
                fullName: 'api builds query strings',
                status: 'passed',
                duration: 12,
                failureMessages: [],
              },
              {
                ancestorTitles: ['api'],
                title: 'returns ApiError',
                fullName: 'api returns ApiError',
                status: 'failed',
                duration: 30,
                failureMessages: ['Expected 401, received 200'],
              },
            ],
          },
        ],
      },
      meta,
    );

    expect(report.state).toBe('failed');
    expect(report.summary).toEqual({
      total: 2,
      passed: 1,
      failed: 1,
      skipped: 0,
      suites: 1,
      suitesFailed: 1,
    });
    expect(report.suites[0].durationMs).toBe(3000);
    expect(report.suites[0].tests[1].failureMessages).toEqual(['Expected 401, received 200']);
  });

  it('treats an empty report as an error', () => {
    const report = parseJestReport({ testResults: [] }, meta);
    expect(report.state).toBe('error');
    expect(report.error).toBe('Jest reported no test suites.');
    expect(report.summary.total).toBe(0);
  });

  it('survives malformed Jest output', () => {
    const report = parseJestReport(null, meta);
    expect(report.state).toBe('error');
    expect(report.suites).toEqual([]);
  });
});
