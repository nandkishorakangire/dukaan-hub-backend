jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: jest.fn() }), { virtual: true });

import { NotificationsController } from './notifications.controller';

function build() {
  const notifications: any = {
    listForUser: jest.fn().mockResolvedValue({ data: [], meta: {}, unreadCount: 0 }),
    unreadCount: jest.fn().mockResolvedValue({ count: 2 }),
    getPreferences: jest.fn().mockResolvedValue({ in_app_enabled: true, email_enabled: false, push_enabled: false, routing: {} }),
    upsertPreferences: jest.fn().mockResolvedValue({ in_app_enabled: true, email_enabled: true, push_enabled: false, routing: {} }),
    markRead: jest.fn().mockResolvedValue({ ok: true }),
    markAllRead: jest.fn().mockResolvedValue({ ok: true, count: 3 }),
    getPublicPushConfig: jest.fn().mockReturnValue({ vapidPublicKey: null, providers: { expo: true, fcm: false, apns: false, webpush: false } }),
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
});
