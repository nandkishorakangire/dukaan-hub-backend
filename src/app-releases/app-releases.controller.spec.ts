import { AppReleasesController, AdminAppReleasesController } from './app-releases.controller';

describe('AppReleases controllers', () => {
  const service = {
    latestPublic: jest.fn(),
    listPublic: jest.fn(),
    getPublicById: jest.fn(),
    download: jest.fn(),
    listAdmin: jest.fn(),
    nextVersion: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    publish: jest.fn(),
    archive: jest.fn(),
    downloadAdmin: jest.fn(),
    remove: jest.fn(),
  } as any;

  beforeEach(() => jest.clearAllMocks());

  describe('AppReleasesController (public)', () => {
    const controller = new AppReleasesController(service);
    const req = { headers: {} } as any;
    const res = { redirect: jest.fn() } as any;

    it.each([
      ['android'],
      ['ios'],
      ['web'],
    ])('delegates latest for %s platform', async (platform) => {
      service.latestPublic.mockResolvedValue({ id: 'r1', platform });
      await controller.latest({ platform, track: 'production' } as any, req);
      expect(service.latestPublic).toHaveBeenCalledWith({ platform, track: 'production' }, req);
    });

    it('delegates public list', async () => {
      await controller.list({ platform: 'web', track: 'production' } as any, req);
      expect(service.listPublic).toHaveBeenCalledWith({ platform: 'web', track: 'production' }, req);
    });

    it('delegates public download', async () => {
      await controller.download('rel-1', req, res);
      expect(service.download).toHaveBeenCalledWith('rel-1', req, res);
    });
  });

  describe('AdminAppReleasesController', () => {
    const controller = new AdminAppReleasesController(service);
    const user = { id: 'admin-1', role: 'admin' } as any;
    const req = { headers: {} } as any;
    const res = { redirect: jest.fn() } as any;

    it('delegates next-version lookup', async () => {
      service.nextVersion.mockResolvedValue({ version_name: '1.0.0', version_code: 1 });
      await controller.nextVersion('web', 'production', user);
      expect(service.nextVersion).toHaveBeenCalledWith(user, { platform: 'web', track: 'production' });
    });

    it('delegates create with multipart file', async () => {
      const dto = { platform: 'web', version_name: '1.0.0', version_code: 1, intent: 'draft' } as any;
      const file = { originalname: 'app.apk' } as any;
      await controller.create(dto, file, user, req);
      expect(service.create).toHaveBeenCalledWith(dto, user, req, file);
    });

    it('delegates update with multipart file', async () => {
      const dto = { version_name: '1.0.1', intent: 'submit' } as any;
      const file = { originalname: 'app.apk' } as any;
      await controller.update('r1', dto, file, user, req);
      expect(service.update).toHaveBeenCalledWith('r1', dto, user, req, file);
    });

    it('delegates admin download', async () => {
      await controller.download('r1', user, req, res);
      expect(service.downloadAdmin).toHaveBeenCalledWith('r1', user, req, res);
    });
  });
});
