import { Module } from '@nestjs/common';
import { CdnAdminController } from './cdn-admin.controller';
import { CdnController } from './cdn.controller';
import { CdnService } from './cdn.service';
import { DrmService } from './drm.service';
import { VideoManifestService } from './video-manifest.service';
import { VideoStreamService } from './video-stream.service';

@Module({
  controllers: [CdnController, CdnAdminController],
  providers: [CdnService, VideoManifestService, VideoStreamService, DrmService],
  exports: [CdnService, VideoManifestService, VideoStreamService, DrmService],
})
export class CdnModule {}
