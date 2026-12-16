import { IpBlocklistService, getClientIp, normalizeIp } from './ip-blocklist.service';

function buildService(initialValue = '') {
  let stored = initialValue;
  const db: any = {
    findMany: jest.fn(async () => (stored ? [{ key: 'security_ip_blocklist', value: stored }] : [])),
    upsert: jest.fn(async (_model: string, args: any) => {
      stored = args.update?.value ?? args.create?.value ?? stored;
      return { key: 'security_ip_blocklist', value: stored };
    }),
  };
  return { service: new IpBlocklistService(db), db, readStored: () => stored };
}

describe('IpBlocklistService', () => {
  it('blocks and unblocks an IP persistently', async () => {
    const { service, readStored } = buildService();

    await service.block('203.0.113.9', { reason: 'credential stuffing', blockedBy: 'ops@dukaanhub.local' });
    expect(await service.isBlocked('203.0.113.9')).toBe(true);
    expect(JSON.parse(readStored())).toHaveLength(1);

    const reloaded = buildService(readStored()).service;
    expect(await reloaded.isBlocked('203.0.113.9')).toBe(true);

    await service.unblock('203.0.113.9');
    expect(await service.isBlocked('203.0.113.9')).toBe(false);
  });

  it('rejects invalid IPs and tolerates corrupt stored JSON', async () => {
    const { service } = buildService('not-json{');
    await expect(service.block('999.0.0.1', {})).rejects.toThrow('Invalid IP');
    expect(await service.list(true)).toEqual([]);
  });

  it('normalizes IPv4-mapped IPv6 and reads client IP from forwarding headers', () => {
    expect(normalizeIp('::ffff:198.51.100.4')).toBe('198.51.100.4');
    expect(getClientIp({ headers: { 'x-forwarded-for': '198.51.100.4, 10.0.0.1' }, ip: '10.0.0.2' })).toBe('198.51.100.4');
    expect(getClientIp({ headers: {}, ip: '::ffff:198.51.100.4' })).toBe('198.51.100.4');
  });
});
