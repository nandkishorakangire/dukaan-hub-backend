import { Module } from '@nestjs/common';
import { AdminMarketplacesController, MarketplacesController } from './marketplaces.controller';
import { MarketplacesService } from './marketplaces.service';

@Module({
  controllers: [MarketplacesController, AdminMarketplacesController],
  providers: [MarketplacesService],
  exports: [MarketplacesService],
})
export class MarketplacesModule {}
