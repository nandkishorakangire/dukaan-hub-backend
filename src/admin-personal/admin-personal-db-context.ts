import { Injectable } from '@nestjs/common';
import { DbAdapter } from '../db/db.service';
import { AdminPersonalPrismaService } from './admin-personal-prisma.service';

/**
 * Small wrapper around AdminPersonalPrismaService so feature services don't depend
 * on the Prisma service's properties directly (keeps ORM/infra swap surface smaller).
 */
@Injectable()
export class AdminPersonalDbContext {
  readonly primary: any;
  readonly replica: any;
  readonly primaryDb: DbAdapter;
  readonly replicaDb: DbAdapter | null;
  readonly primaryProvider: 'sqlite' | 'postgresql';
  readonly replicaProvider: 'sqlite' | 'postgresql' | null;
  readonly replicaEnabled: boolean;

  constructor(private readonly prisma: AdminPersonalPrismaService) {
    this.primary = prisma.primary;
    this.replica = prisma.replica;
    this.primaryDb = new DbAdapter(prisma.primary);
    this.replicaDb = prisma.replica ? new DbAdapter(prisma.replica) : null;
    this.primaryProvider = prisma.primaryProvider;
    this.replicaProvider = prisma.replicaProvider;
    this.replicaEnabled = prisma.replicaEnabled;
  }
}
