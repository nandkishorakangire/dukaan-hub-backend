import { ActivityAuditMiddleware, deriveActivity, shouldRecordActivity } from './activity-audit.middleware';
import { requestContext } from '../common/request-context';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

const flush = async () => {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
};

function buildMiddleware() {
  const audit = { log: jest.fn().mockResolvedValue({ id: 'a1' }) } as any;
  const middleware = new ActivityAuditMiddleware(audit);
  return { audit, middleware };
}

function buildRes(statusCode = 200) {
  const listeners: Record<string, Array<(...args: any[]) => void>> = {};
  const res: any = {
    statusCode,
    end: jest.fn(() => res),
    on: jest.fn((event: string, cb: (...args: any[]) => void) => {
      (listeners[event] ||= []).push(cb);
      return res;
    }),
    emitClose: () => (listeners.close || []).forEach((cb) => cb()),
  };
  return res;
}

describe('deriveActivity', () => {
  it('derives create/read/update actions with entity ids', () => {
    expect(deriveActivity('POST', '/api/v1/orders')).toEqual({ action: 'order.create', entityType: 'order', entityId: undefined });
    expect(deriveActivity('GET', '/api/v1/products')).toEqual({ action: 'product.read', entityType: 'product', entityId: undefined });
    expect(deriveActivity('GET', `/api/v1/products/${ORDER_ID}`)).toEqual({ action: 'product.read_detail', entityType: 'product', entityId: ORDER_ID });
    expect(deriveActivity('PATCH', `/api/v1/orders/${ORDER_ID}/status`)).toEqual({ action: 'order.status', entityType: 'order', entityId: ORDER_ID });
    expect(deriveActivity('DELETE', `/api/v1/addresses/${ORDER_ID}`)).toEqual({ action: 'address.delete', entityType: 'address', entityId: ORDER_ID });
  });

  it('derives auth, webhook, and admin-prefixed actions', () => {
    expect(deriveActivity('POST', '/api/v1/auth/login')).toEqual({ action: 'auth.login', entityType: 'auth', entityId: undefined });
    expect(deriveActivity('POST', '/api/v1/auth/otp/request')).toEqual({ action: 'auth.otp_request', entityType: 'auth', entityId: undefined });
    expect(deriveActivity('GET', '/api/v1/admin/audit-logs')).toEqual({ action: 'audit_log.read', entityType: 'audit_log', entityId: undefined });
    expect(deriveActivity('POST', '/webhooks/v1/payments/razorpay').action).toContain('payment.');
  });
});

describe('shouldRecordActivity', () => {
  it('records API/webhook/internal traffic but skips monitor polling and preflight', () => {
    expect(shouldRecordActivity('GET', '/api/v1/orders')).toBe(true);
    expect(shouldRecordActivity('POST', '/webhooks/v1/payments/razorpay')).toBe(true);
    expect(shouldRecordActivity('POST', '/api/v1/monitor/jobs/sync/run')).toBe(true);
    expect(shouldRecordActivity('GET', '/api/v1/monitor/status')).toBe(false);
    expect(shouldRecordActivity('GET', '/health')).toBe(false);
    expect(shouldRecordActivity('OPTIONS', '/api/v1/orders')).toBe(false);
  });
});

describe('ActivityAuditMiddleware', () => {
  it('records a successful request before ending the response', async () => {
    const { audit, middleware } = buildMiddleware();
    const req: any = {
      method: 'POST',
      originalUrl: '/api/v1/orders',
      url: '/api/v1/orders',
      user: { id: USER_ID, name: 'Buyer', role: 'buyer' },
      params: {},
      query: {},
      body: { items: [] },
      headers: { 'user-agent': 'jest' },
      ip: '127.0.0.1',
    };
    const res = buildRes(201);
    const endMock = res.end;
    const next = jest.fn();

    await requestContext.run({ requestId: 'req-1' }, async () => {
      middleware.use(req, res, next);
      res.end('{}');
      await flush();
    });

    expect(next).toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledTimes(1);
    const call = audit.log.mock.calls[0][0];
    expect(call).toMatchObject({ actorId: USER_ID, actorType: 'buyer', action: 'order.create', entityType: 'order' });
    expect(call.details).toMatchObject({ outcome: 'success', status_code: 201, method: 'POST', body_keys: ['items'] });
    expect(endMock).toHaveBeenCalledWith('{}');
  });

  it('records guard-style failures with anonymous actor', async () => {
    const { audit, middleware } = buildMiddleware();
    const req: any = {
      method: 'POST',
      originalUrl: '/api/v1/auth/login',
      url: '/api/v1/auth/login',
      params: {},
      query: {},
      body: { email: 'a@b.com', password: 'secret' },
      headers: {},
    };
    const res = buildRes(401);
    const next = jest.fn();

    await requestContext.run({ requestId: 'req-2' }, async () => {
      middleware.use(req, res, next);
      res.end();
      await flush();
    });

    expect(audit.log).toHaveBeenCalledTimes(1);
    const call = audit.log.mock.calls[0][0];
    expect(call).toMatchObject({ actorId: null, actorType: 'anonymous', action: 'auth.login', entityType: 'auth' });
    expect(call.details).toMatchObject({ outcome: 'failure', status_code: 401 });
    expect(call.details.body_keys).toEqual(['email', 'password']);
  });

  it('skips the generic entry when a handler already wrote an explicit audit log', async () => {
    const { audit, middleware } = buildMiddleware();
    const req: any = {
      method: 'PATCH',
      originalUrl: `/api/v1/orders/${ORDER_ID}/status`,
      url: `/api/v1/orders/${ORDER_ID}/status`,
      user: { id: USER_ID, name: 'Admin', role: 'admin' },
      params: { id: ORDER_ID },
      query: {},
      body: {},
      headers: {},
    };
    const res = buildRes(200);
    const endMock = res.end;
    const next = jest.fn();

    await requestContext.run({ requestId: 'req-3', auditLogged: true }, async () => {
      middleware.use(req, res, next);
      res.end();
      await flush();
    });

    expect(audit.log).not.toHaveBeenCalled();
    expect(endMock).toHaveBeenCalled();
  });

  it('does not wrap excluded monitor polling', async () => {
    const { audit, middleware } = buildMiddleware();
    const req: any = { method: 'GET', originalUrl: '/api/v1/monitor/status', url: '/api/v1/monitor/status', params: {}, query: {}, headers: {} };
    const res = buildRes(200);
    const next = jest.fn();

    middleware.use(req, res, next);
    res.end();
    await flush();

    expect(next).toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });
});
