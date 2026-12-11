import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { DbService } from './db.service';

@Global()
@Module({
  providers: [PrismaService, DbService],
  exports: [PrismaService, DbService],
})
export class DatabaseModule {}

// Backward-compat alias (prefer DatabaseModule in new code)
export { DatabaseModule as PrismaModule };
