import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { CdnController } from './cdn.controller';

describe('CdnController auth metadata', () => {
  const reflector = new Reflector();

  it('requires authentication for video manifests', () => {
    expect(
      reflector.get(IS_PUBLIC_KEY, CdnController.prototype.videoManifestRoute),
    ).toBeUndefined();
  });

  it('keeps image delivery and status public', () => {
    expect(reflector.get(IS_PUBLIC_KEY, CdnController.prototype.image)).toBe(true);
    expect(reflector.get(IS_PUBLIC_KEY, CdnController.prototype.status)).toBe(true);
  });

  it('requires authentication for DRM policy and license routes', () => {
    expect(reflector.get(IS_PUBLIC_KEY, CdnController.prototype.drmPolicy)).toBeUndefined();
    expect(reflector.get(IS_PUBLIC_KEY, CdnController.prototype.drmLicense)).toBeUndefined();
  });
});
