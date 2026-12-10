import { BadRequestException } from '@nestjs/common';
import { AppReleasesService } from './app-releases.service';

describe('AppReleasesService', () => {
  const prisma = {
    appRelease: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    mediaAsset: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  } as any;

  const audit = { log: jest.fn().mockResolvedValue(undefined) } as any;
  const storage = {
    saveMedia: jest.fn(),
    deleteObject: jest.fn(),
    getAccessUrl: jest.fn(),
    readObject: jest.fn(),
  } as any;

  const admin = { id: 'admin-1', name: 'Admin', role: 'admin' } as any;
  const req = { protocol: 'https', get: () => 'api.example.com', headers: {} } as any;

  let service: AppReleasesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AppReleasesService(prisma, audit, storage);
    prisma.$transaction.mockImplementation(async (arg: any) => {
      if (typeof arg === 'function') return arg(prisma);
      return Promise.all(arg);
    });
  });

  describe('nextVersion', () => {
    it.each([
      ['android'],
      ['ios'],
      ['web'],
    ])('returns default first version for %s when no releases exist', async (platform) => {
      prisma.appRelease.findMany.mockResolvedValue([]);

      const res = await service.nextVersion(admin, { platform, track: 'production' } as any);

      expect(res).toMatchObject({
        platform,
        track: 'production',
        version_name: '1.0.0',
        version_code: 1,
        max_published_archived_code: 0,
      });
    });

    it('bumps from max published/archived version for platform+track', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.0.0', version_code: 1, status: 'published', download_count: 0, first_downloaded_at: null },
        { id: 'r2', version_name: '1.0.1', version_code: 2, status: 'archived', download_count: 0, first_downloaded_at: null },
        { id: 'r3', version_name: '2.0.0', version_code: 3, status: 'draft', download_count: 0, first_downloaded_at: null }, // draft higher code exists, but next baseline follows published/archived
      ]);

      const res = await service.nextVersion(admin, { platform: 'android', track: 'production' } as any);

      expect(res.version_name).toBe('1.0.2');
      expect(res.version_code).toBe(3); // max published/archived code is 2 => next is 3
      expect(res.max_published_archived_code).toBe(2);
      expect(res.max_code).toBe(3);
    });
  });

  describe('version rules', () => {
    it('rejects reusing published/archived version name+code', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.0.0', version_code: 1, status: 'published', download_count: 0, first_downloaded_at: null },
      ]);

      await expect(
        service.create({ platform: 'android', track: 'production', version_name: '1.0.0', version_code: 1, status: 'draft', intent: 'draft' } as any, admin, req),
      ).rejects.toThrow('This version name and code was already published/archived and cannot be reused');
    });

    it('allows same name+code in draft when no published/archived conflict exists', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.0.0', version_code: 1, status: 'draft', download_count: 0, first_downloaded_at: null },
      ]);
      prisma.appRelease.create.mockResolvedValue({
        id: 'r2', platform: 'android', track: 'production', version_name: '1.0.0', version_code: 1,
        status: 'draft', is_mandatory: false, upload_status: 'none', download_count: 0,
        created_at: new Date(), updated_at: new Date(),
      });

      const res = await service.create({ platform: 'android', track: 'production', version_name: '1.0.0', version_code: 1, intent: 'draft' } as any, admin, req);

      expect(res.status).toBe('draft');
      expect(prisma.appRelease.create).toHaveBeenCalled();
    });

    it('rejects submit when same name+code is already used by another release', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.0.1', version_code: 2, status: 'draft', download_count: 0, first_downloaded_at: null },
      ]);

      await expect(
        service.create({ platform: 'android', track: 'production', version_name: '1.0.1', version_code: 2, status: 'published', intent: 'submit', download_url: 'https://example.com/app.apk' } as any, admin, req),
      ).rejects.toThrow('This version name and code is already used by another release');
    });

    it('rejects lower/previous version code than published/archived baseline', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.0.5', version_code: 5, status: 'published', download_count: 0, first_downloaded_at: null },
      ]);

      await expect(
        service.create({ platform: 'android', track: 'production', version_name: '1.0.6', version_code: 5, intent: 'submit', download_url: 'https://example.com/app.apk' } as any, admin, req),
      ).rejects.toThrow('version_code must be >= 6');
    });

    it('rejects lower/previous version name than published/archived baseline', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.2.0', version_code: 10, status: 'published', download_count: 0, first_downloaded_at: null },
      ]);

      await expect(
        service.create({ platform: 'android', track: 'production', version_name: '1.1.9', version_code: 11, intent: 'submit', download_url: 'https://example.com/app.apk' } as any, admin, req),
      ).rejects.toThrow('version_name must be >= 1.2.0');
    });

    it('allows same version name with higher next code', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.2.0', version_code: 10, status: 'published', download_count: 0, first_downloaded_at: null },
      ]);
      prisma.appRelease.create.mockResolvedValue({
        id: 'r2', platform: 'android', track: 'production', version_name: '1.2.0', version_code: 11,
        status: 'draft', is_mandatory: false, upload_status: 'none', download_count: 0,
        created_at: new Date(), updated_at: new Date(),
      });

      const res = await service.create({ platform: 'android', track: 'production', version_name: '1.2.0', version_code: 11, intent: 'draft' } as any, admin, req);
      expect(res.version_name).toBe('1.2.0');
      expect(res.version_code).toBe(11);
    });

    it('blocks reuse/downloaded lower version code (also blocked by baseline rule)', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.0.0', version_code: 1, status: 'published', download_count: 3, first_downloaded_at: new Date() },
      ]);

      await expect(
        service.create({ platform: 'android', track: 'production', version_name: '1.0.1', version_code: 1, intent: 'draft' } as any, admin, req),
      ).rejects.toThrow('version_code must be >= 2');
    });

    it('blocks reuse of a downloaded version code even when baseline is lower', async () => {
      prisma.appRelease.findMany.mockResolvedValue([
        { id: 'r1', version_name: '1.0.0', version_code: 1, status: 'archived', download_count: 0, first_downloaded_at: null },
        { id: 'r2', version_name: '1.0.1', version_code: 2, status: 'draft', download_count: 5, first_downloaded_at: new Date() }, // downloaded draft row
      ]);

      await expect(
        service.create({ platform: 'android', track: 'production', version_name: '1.0.2', version_code: 2, intent: 'draft' } as any, admin, req),
      ).rejects.toThrow('This version code was already downloaded by users and cannot be reused');
    });
  });

  describe('platform-specific publish validation', () => {
    it.each([
      ['android'],
      ['ios'],
    ])('requires download source for %s submit', async (platform) => {
      prisma.appRelease.findMany.mockResolvedValue([]);

      await expect(
        service.create({ platform, track: 'production', version_name: '1.0.0', version_code: 1, status: 'published', intent: 'submit' } as any, admin, req),
      ).rejects.toThrow('Either download_url or file_asset_id is required');
    });

    it('allows web/PWA submit without file or download URL', async () => {
      prisma.appRelease.findMany.mockResolvedValue([]);
      prisma.appRelease.create.mockResolvedValue({
        id: 'web1', platform: 'web', track: 'production', version_name: '1.0.0', version_code: 1,
        status: 'published', is_mandatory: false, upload_status: 'none', download_count: 0,
        published_at: new Date(), created_at: new Date(), updated_at: new Date(),
      });

      const res = await service.create({ platform: 'web', track: 'production', version_name: '1.0.0', version_code: 1, status: 'published', intent: 'submit' } as any, admin, req);

      expect(res.platform).toBe('web');
      expect(res.status).toBe('published');
    });
  });

  describe('delete lock', () => {
    it('blocks deleting a downloaded release', async () => {
      prisma.appRelease.findUnique.mockResolvedValue({ id: 'r1', download_count: 1, first_downloaded_at: new Date(), file_asset_id: null });

      await expect(service.remove('r1', admin)).rejects.toThrow('Downloaded releases cannot be deleted');
      expect(prisma.appRelease.delete).not.toHaveBeenCalled();
    });

    it('deletes never-downloaded release', async () => {
      prisma.appRelease.findUnique.mockResolvedValue({ id: 'r2', platform: 'web', version_code: 2, download_count: 0, first_downloaded_at: null, file_asset_id: null });
      prisma.appRelease.delete.mockResolvedValue({ id: 'r2' });

      const res = await service.remove('r2', admin);

      expect(res).toEqual({ success: true });
      expect(prisma.appRelease.delete).toHaveBeenCalledWith({ where: { id: 'r2' } });
    });
  });

  describe('filename version check', () => {
    it('rejects upload when filename version token mismatches version_name', async () => {
      prisma.appRelease.findMany.mockResolvedValue([]);
      const file = { originalname: 'DukaanHub-1.0.1.apk', mimetype: 'application/vnd.android.package-archive', size: 100, buffer: Buffer.from('apk') } as any;

      await expect(
        service.create({ platform: 'android', track: 'production', version_name: '1.0.2', version_code: 2, status: 'published', intent: 'submit' } as any, admin, req, file),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
