import type { ConfigService } from '@nestjs/config';
import { ServerSettingsService } from './server-settings.service';

describe('ServerSettingsService', () => {
  it('reports configuration values without leaking secrets', () => {
    const values: Record<string, unknown> = {
      nodeEnv: 'development',
      port: 4000,
      corsOrigins: ['https://dukaanhub-web.vercel.app'],
      'throttle.limit': 120,
      'automatedTesting.projectPath': 'C:/apps/DukaanHub',
      'jwt.accessSecret': 'super-secret-value',
      'payments.razorpayKeyId': '',
    };
    const config = {
      get: (key: string) => values[key],
    } as ConfigService;
    const original = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://user:password@host/db';

    const result = new ServerSettingsService(config, {} as any, {} as any).getSettings();

    expect(result.groups.map((group) => group.title)).toContain('Integrations');
    const allValues = result.groups.flatMap((group) => group.items.map((item) => item.value));
    expect(allValues).not.toContain('super-secret-value');
    expect(allValues).not.toContain('postgresql://user:password@host/db');
    expect(allValues).toContain('Configured');
    expect(allValues).toContain('Not configured');
    expect(result.groups.flatMap((group) => group.items)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'Project path', value: 'C:/apps/DukaanHub' }),
      ]),
    );

    if (original === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = original;
  });
});
