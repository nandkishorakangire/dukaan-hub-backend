import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

type ModelName =
  | 'user' | 'refreshToken' | 'otpCode' | 'passwordResetToken' | 'socialAuthChallenge' | 'emailChangeRequest'
  | 'monitorUser' | 'monitorSession'
  | string;

/**
 * Single DB adapter (ORM/ODM swap point).
 *
 * Preferred service syntax (low learning curve):
 *   await this.db.findOne('user', { where: { id } })
 *   await this.db.findMany('order', { where: { user_id }, orderBy: { created_at: 'desc' } })
 *   await this.db.create('refreshToken', { data: { ... } })
 *   await this.db.updateOne('user', { where: { id }, data: { ... } })
 *   await this.db.updateMany('refreshToken', { where: { ... }, data: { ... } })
 *   await this.db.deleteOne('model', { where: { id } })
 *   await this.db.deleteMany('model', { where: { ... } })
 *   await this.db.count('user', { where })
 *   await this.db.transaction([...]) / this.db.transaction(async (tx) => ...)
 *
 * Escape hatch for ORM-specific/complex cases:
 *   await this.db.raw((client) => client.$queryRaw`SELECT 1`)
 *
 * See docs/db-adapter.md for migration notes.
 */
export class DbAdapter {
  constructor(private readonly client: any) {}
  private m(model: ModelName): any { return (this.client as any)[model]; }

  findOne(model: ModelName, args: any = {}): Promise<any> {
    if (args?.select || args?.include || args?.orderBy || args?.skip || args?.take || args?.cursor) {
      return this.m(model).findFirst(args);
    }
    return this.m(model).findUnique ? this.m(model).findUnique(args) : this.m(model).findFirst(args);
  }

  findFirst(model: ModelName, args: any = {}): Promise<any> { return this.m(model).findFirst(args); }
  findMany(model: ModelName, args: any = {}): Promise<any[]> { return this.m(model).findMany(args); }
  create(model: ModelName, args: any): Promise<any> { return this.m(model).create(args); }
  createMany(model: ModelName, args: any): Promise<any> { return this.m(model).createMany(args); }
  updateOne(model: ModelName, args: any): Promise<any> { return this.m(model).update(args); }
  updateMany(model: ModelName, args: any): Promise<any> { return this.m(model).updateMany(args); }
  upsert(model: ModelName, args: any): Promise<any> { return this.m(model).upsert(args); }
  deleteOne(model: ModelName, args: any): Promise<any> { return this.m(model).delete(args); }
  deleteMany(model: ModelName, args: any): Promise<any> { return this.m(model).deleteMany(args); }
  count(model: ModelName, args: any = {}): Promise<number> { return this.m(model).count(args); }
  aggregate(model: ModelName, args: any): Promise<any> { return this.m(model).aggregate(args); }
  groupBy(model: ModelName, args: any): Promise<any> { return this.m(model).groupBy(args); }
  transaction<T = any>(input: any): Promise<T> { return this.client.$transaction(input); }
  $queryRaw<T = any>(...args: any[]): Promise<T> { return this.client.$queryRaw(...args); }
  $queryRawUnsafe<T = any>(...args: any[]): Promise<T> { return this.client.$queryRawUnsafe(...args); }
  $executeRaw<T = any>(...args: any[]): Promise<T> { return this.client.$executeRaw(...args); }
  $executeRawUnsafe<T = any>(...args: any[]): Promise<T> { return this.client.$executeRawUnsafe(...args); }
  raw<T = any>(fn: (client: any) => Promise<T>): Promise<T> { return fn(this.client); }
}

@Injectable()
export class DbService extends DbAdapter {
  constructor(private readonly prisma: PrismaService) {
    super(prisma);
  }

  isHealthy(): Promise<boolean> {
    return this.prisma.isHealthy();
  }
}
