import { Injectable } from '@nestjs/common';
import { DbAdapter } from '../db/db.service';
import { AdminPersonalPrismaService } from './admin-personal-prisma.service';

/**
 * Small wrapper around AdminPersonalPrismaService so feature services don't depend
 * on the Prisma service's properties directly (keeps ORM/infra swap surface smaller).
 */
@Injectable()
export class AdminPersonalDbContext {
  readonly enabled: boolean;
  readonly primary: any;
  readonly replica: any;
  readonly primaryDb: DbAdapter | null;
  readonly replicaDb: DbAdapter | null;
  readonly primaryProvider: 'sqlite' | 'postgresql' | null;
  readonly replicaProvider: 'sqlite' | 'postgresql' | null;
  readonly replicaEnabled: boolean;

  constructor(private readonly prisma: AdminPersonalPrismaService) {
    this.enabled = prisma.enabled;
    this.primary = prisma.primary;
    this.replica = prisma.replica;
    this.primaryDb = prisma.primary ? new DbAdapter(prisma.primary) : null;
    this.replicaDb = prisma.replica ? new DbAdapter(prisma.replica) : null;
    this.primaryProvider = prisma.primaryProvider;
    this.replicaProvider = prisma.replicaProvider;
    this.replicaEnabled = prisma.replicaEnabled;
  }
}
