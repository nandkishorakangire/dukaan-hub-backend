jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: jest.fn() }), { virtual: true });

import { NotificationsController } from './notifications.controller';

function build() {
  const notifications: any = {
    listForUser: jest.fn().mockResolvedValue({ data: [{ id: 'n1' }], meta: { total: 1 }, unreadCount: 1 }),
    unreadCount: jest.fn().mockResolvedValue({ count: 2 }),
    getPreferences: jest.fn().mockResolvedValue({ in_app_enabled: true, email_enabled: false, push_enabled: false, routing: {} }),
    upsertPreferences: jest.fn().mockResolvedValue({ in_app_enabled: true, email_enabled: true, push_enabled: false, routing: {} }),
    markRead: jest.fn().mockResolvedValue({ ok: true }),
    markAllRead: jest.fn().mockResolvedValue({ ok: true, count: 3 }),
    getPublicPushConfig: jest.fn().mockReturnValue({ vapidPublicKey: null, providers: { expo: true, fcm: false, apns: false, webpush: false } }),
    listPushTokens: jest.fn().mockResolvedValue([{ id: 't1' }]),
    registerPushToken: jest.fn().mockResolvedValue({ id: 't1', token: 'ExponentPushToken[x]' }),
    unregisterPushToken: jest.fn().mockResolvedValue({ ok: true }),
  };
  const controller = new NotificationsController(notifications);
  return { controller, notifications };
}

describe('NotificationsController', () => {
  const user = { id: 'u1' } as any;

  it('returns unread count', async () => {
    const { controller } = build();
    await expect(controller.unreadCount(user)).resolves.toEqual({ count: 2 });
  });

  it('updates preferences', async () => {
    const { controller, notifications } = build();
    const res = await controller.updatePreferences(user, { email_enabled: true } as any);
    expect(notifications.upsertPreferences).toHaveBeenCalledWith('u1', { email_enabled: true });
    expect(res.email_enabled).toBe(true);
  });

  it('returns public push config', () => {
    const { controller } = build();
    const cfg = controller.getPushConfig();
    expect(cfg.providers.expo).toBe(true);
  });

  it('lists notifications for user', async () => {
    const { controller, notifications } = build();
    const res = await controller.list(user, '1', '20', undefined as any);
    expect(notifications.listForUser).toHaveBeenCalledWith('u1', { page: 1, limit: 20, unreadOnly: false });
    expect(res.data).toHaveLength(1);
  });

  it('gets and updates preferences', async () => {
    const { controller, notifications } = build();
    await controller.getPreferences(user);
    expect(notifications.getPreferences).toHaveBeenCalledWith('u1');
  });

  it('registers and unregisters push token', async () => {
    const { controller, notifications } = build();
    await controller.registerPushToken(user, { token: 'ExponentPushToken[x]', platform: 'android' } as any);
    expect(notifications.registerPushToken).toHaveBeenCalledWith('u1', expect.objectContaining({ token: 'ExponentPushToken[x]' }));
    await controller.unregisterPushToken(user, { token: 'ExponentPushToken[x]' } as any);
    expect(notifications.unregisterPushToken).toHaveBeenCalledWith('u1', 'ExponentPushToken[x]');
  });
});
