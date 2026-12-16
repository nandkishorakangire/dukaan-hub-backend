import { IpBlocklistMiddleware } from './ip-blocklist.middleware';

function buildRes() {
  const res: any = {
    status: jest.fn(() => res),
    json: jest.fn(() => res),
  };
  return res;
}

describe('IpBlocklistMiddleware', () => {
  it('rejects blocked IPs with 403 and does not call next', async () => {
    const service: any = { isBlocked: jest.fn().mockResolvedValue(true) };
    const middleware = new IpBlocklistMiddleware(service);
    const req: any = { originalUrl: '/api/v1/orders', url: '/api/v1/orders', headers: { 'x-forwarded-for': '203.0.113.9' }, ip: '10.0.0.1' };
    const res = buildRes();
    const next = jest.fn();

    await middleware.use(req, res, next);

    expect(service.isBlocked).toHaveBeenCalledWith('203.0.113.9');
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });

  it('allows non-blocked IPs and never blocks monitor-operator paths', async () => {
    const service: any = { isBlocked: jest.fn().mockResolvedValue(false) };
    const middleware = new IpBlocklistMiddleware(service);
    const res = buildRes();
    const next = jest.fn();

    await middleware.use({ originalUrl: '/api/v1/orders', headers: {}, ip: '198.51.100.2' } as any, res, next);
    expect(next).toHaveBeenCalledTimes(1);

    service.isBlocked.mockResolvedValue(true);
    await middleware.use({ originalUrl: '/api/v1/monitor/status', headers: {}, ip: '203.0.113.9' } as any, res, next);
    expect(next).toHaveBeenCalledTimes(2);
  });
});
