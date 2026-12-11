import { Injectable } from '@nestjs/common';
import { DbAdapter } from '../db/db.service';
import { AdminPersonalPrismaService } from './admin-personal-prisma.service';

/**
 * Small wrapper around AdminPersonalPrismaService so feature services don't depend
 * on the Prisma service's properties directly (keeps ORM/infra swap surface smaller).
 */
@Injectable()
export class AdminPersonalDbContext {
  constructor(private readonly prisma: AdminPersonalPrismaService) {}

  get enabled(): boolean { return this.prisma.enabled; }
  get primary(): any { return this.prisma.primary; }
  get replica(): any { return this.prisma.replica; }
  get primaryDb(): DbAdapter | null { return this.prisma.primary ? new DbAdapter(this.prisma.primary) : null; }
  get replicaDb(): DbAdapter | null { return this.prisma.replica ? new DbAdapter(this.prisma.replica) : null; }
  get primaryProvider(): 'sqlite' | 'postgresql' | null { return this.prisma.primaryProvider; }
  get replicaProvider(): 'sqlite' | 'postgresql' | null { return this.prisma.replicaProvider; }
  get replicaEnabled(): boolean { return this.prisma.replicaEnabled; }
}
