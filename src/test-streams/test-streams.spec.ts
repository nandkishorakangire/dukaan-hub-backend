import { NotFoundException } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { TestStreamsController } from './test-streams.controller';
import { TestStreamsService } from './test-streams.service';

describe('TestStreams', () => {
  const service = new TestStreamsService();

  it('returns the full catalog with verification metadata', () => {
    const result = service.list();
    expect(result.streams.length).toBeGreaterThan(10);
    expect(result.verifiedAt).toBe('2026-11-28');
    expect(result.resources.length).toBeGreaterThan(0);
    expect(result.referenceOnly.length).toBeGreaterThan(0);
    expect(result.streams.some((stream) => stream.url === 'https://mux.dev')).toBe(false);
  });

  it('filters by protocol and feature', () => {
    expect(service.list({ protocol: 'dash' }).streams.every((s) => s.protocol === 'dash')).toBe(true);
    expect(
      service.list({ feature: 'multi-audio' }).streams.every((s) => s.features.includes('multi-audio')),
    ).toBe(true);
  });

  it('looks up one stream including reference-only entries', () => {
    expect(service.findOne('hls-angel-one').protocol).toBe('hls');
    expect(service.findOne('hls-bitmovin-sintel').provider).toBe('Bitmovin');
    expect(() => service.findOne('missing')).toThrow(NotFoundException);
  });

  it.each(['list', 'resources', 'findOne'] as const)('%s is public', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, TestStreamsController.prototype[handler]),
    ).toBe(true);
  });
});
