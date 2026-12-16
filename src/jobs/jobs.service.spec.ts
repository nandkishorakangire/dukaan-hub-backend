import { JobsService } from './jobs.service';

describe('JobsService activity audit', () => {
  it('writes a persistent system audit entry for successful and failed runs', async () => {
    const audit = { log: jest.fn().mockResolvedValue({ id: 'a1' }) } as any;
    const service = new JobsService(audit);

    service.register({
      id: 'ok-job',
      name: 'OK job',
      description: 'test',
      enabled: false,
      scheduleType: 'manual',
      timeoutMs: 5000,
      maxRetries: 0,
      run: async () => ({ done: true }),
    } as any);
    service.register({
      id: 'bad-job',
      name: 'Bad job',
      description: 'test',
      enabled: false,
      scheduleType: 'manual',
      timeoutMs: 5000,
      maxRetries: 0,
      run: async () => {
        throw new Error('boom');
      },
    } as any);

    await service.runManual('ok-job', 'tester');
    await service.runManual('bad-job', 'tester');

    expect(audit.log).toHaveBeenCalledTimes(2);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      actorType: 'system',
      source: 'manual',
      action: 'job.run.success',
      entityType: 'job',
      entityId: 'ok-job',
    }));
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      actorType: 'system',
      source: 'manual',
      action: 'job.run.failure',
      entityType: 'job',
      entityId: 'bad-job',
    }));
  });
});
