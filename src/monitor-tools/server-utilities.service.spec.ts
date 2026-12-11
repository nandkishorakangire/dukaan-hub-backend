import { Controller, Get, Module, Post } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Public } from '../common/decorators/public.decorator';
import { DatabaseModule } from '../db/database.module';
import { DbService } from '../db/db.service';
import { StorageService } from '../storage/storage.service';
import { MonitorToolsModule } from './monitor-tools.module';
import { ServerUtilitiesService } from './server-utilities.service';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';

@Controller('sample')
class SampleController {
  @Public()
  @Get('ping')
  ping(): void {}

  @Post('save')
  save(): void {}
}

@Module({ controllers: [SampleController] })
class SampleModule {}

describe('ServerUtilitiesService.listRoutes', () => {
  it('resolves all MonitorToolsModule providers', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule, MonitorToolsModule],
    })
      .overrideProvider(DbService)
      .useValue({ $queryRaw: async () => 1 })
      .overrideGuard(MonitorAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    expect(moduleRef.get(ServerUtilitiesService)).toBeDefined();
  });

  it('discovers controller handlers with paths and access levels', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SampleModule],
      providers: [
        ServerUtilitiesService,
        DiscoveryService,
        Reflector,
        { provide: ConfigService, useValue: { get: () => undefined } },
        { provide: DbService, useValue: { $queryRaw: async () => 1 } },
        { provide: StorageService, useValue: {} },
      ],
    }).compile();

    const routes = moduleRef.get(ServerUtilitiesService).listRoutes();

    expect(routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: 'GET',
          path: '/api/v1/sample/ping',
          access: 'public',
          handler: 'SampleController.ping',
        }),
        expect.objectContaining({
          method: 'POST',
          path: '/api/v1/sample/save',
          access: 'authenticated',
          handler: 'SampleController.save',
        }),
      ]),
    );
  });
});
