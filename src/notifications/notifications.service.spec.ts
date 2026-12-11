jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: jest.fn() }), { virtual: true });

import { NotificationsService } from './notifications.service';

function build() {
  const prisma: any = {
    notificationPreference: { findUnique: jest.fn(), upsert: jest.fn() },
    notification: { create: jest.fn(), createMany: jest.fn(), findMany: jest.fn(), count: jest.fn(), updateMany: jest.fn() },
    pushDeviceToken: { upsert: jest.fn(), updateMany: jest.fn(), findMany: jest.fn() },
    user: { findUnique: jest.fn() },
  };
  const db: any = {
    findOne: jest.fn((model: string, args: any) => prisma[model].findUnique(args)),
    findMany: jest.fn((model: string, args: any) => prisma[model].findMany(args)),
    create: jest.fn((model: string, args: any) => prisma[model].create(args)),
    createMany: jest.fn((model: string, args: any) => prisma[model].createMany(args)),
    updateMany: jest.fn((model: string, args: any) => prisma[model].updateMany(args)),
    upsert: jest.fn((model: string, args: any) => prisma[model].upsert(args)),
    count: jest.fn((model: string, args: any) => prisma[model].count(args)),
  };
  const config: any = { get: jest.fn((k: string) => ({ VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', FCM_PROJECT_ID: '' }[k] ?? '')) };
  const emailSender: any = { send: jest.fn().mockResolvedValue(undefined), sendVerificationCode: jest.fn() };
  const phoneOtp: any = { send: jest.fn() };
  const svc = new NotificationsService(emailSender, phoneOtp, db as any, config);
  return { svc, prisma, db, config, emailSender };
}

describe('NotificationsService dispatch/prefs', () => {
  it('returns defaults when no preference row exists', async () => {
    const { svc, prisma } = build();
    prisma.notificationPreference.findUnique.mockResolvedValue(null);
    const prefs = await svc.getPreferences('u1');
    expect(prefs).toMatchObject({ user_id: 'u1', in_app_enabled: true, email_enabled: false, push_enabled: false });
  });

  it('dispatch respects routing overrides and creates in-app notification', async () => {
    const { svc, prisma } = build();
    prisma.notificationPreference.findUnique.mockResolvedValue({ in_app_enabled: true, email_enabled: false, push_enabled: false, routing: { 'refund.requested': { in_app: true, email: false, push: false } } });
    prisma.notification.create.mockResolvedValue({ id: 'n1' });
    const res = await svc.dispatch({ user_id: 'u1', type: 'refund.requested', title: 'Refund requested', body: 'b' });
    expect(res.in_app).toBe(true);
    expect(res.email).toBe(false);
    expect(prisma.notification.create).toHaveBeenCalled();
  });

  it('dispatch sends email when enabled and user has email', async () => {
    const { svc, prisma, emailSender } = build();
    prisma.notificationPreference.findUnique.mockResolvedValue({ in_app_enabled: false, email_enabled: true, push_enabled: false, routing: {} });
    prisma.user.findUnique.mockResolvedValue({ email: 'u@example.com' });
    const res = await svc.dispatch({ user_id: 'u1', type: 'refund.approved', title: 'Approved', body: 'ok' });
    expect(res.email).toBe(true);
    expect(emailSender.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'u@example.com', subject: '[DukaanHub] Approved' }));
  });

  it('upsertPreferences merges routing', async () => {
    const { svc, prisma } = build();
    prisma.notificationPreference.upsert.mockResolvedValue({ in_app_enabled: true, email_enabled: true, push_enabled: false, routing: { 'refund.requested': { in_app: true, email: true, push: false } } });
    const res = await svc.upsertPreferences('u1', { email_enabled: true, routing: { 'refund.requested': { in_app: true, email: true, push: false } } });
    expect(res.email_enabled).toBe(true);
    expect(res.routing['refund.requested'].email).toBe(true);
  });

  it('registers push token and public config reports no secrets', async () => {
    const { svc, prisma } = build();
    prisma.pushDeviceToken.upsert.mockResolvedValue({ id: 't1', token: 'ExponentPushToken[abc]' });
    const row = await svc.registerPushToken('u1', { token: 'ExponentPushToken[abc]', platform: 'android' });
    expect(row.id).toBe('t1');
    const cfg = svc.getPublicPushConfig();
    expect(cfg.providers.expo).toBe(true);
    expect(cfg).not.toHaveProperty('VAPID_PRIVATE_KEY');
  });

  it('markAllRead returns count', async () => {
    const { svc, prisma } = build();
    prisma.notification.updateMany.mockResolvedValue({ count: 3 });
    const res = await svc.markAllRead('u1');
    expect(res).toEqual({ ok: true, count: 3 });
  });
});
