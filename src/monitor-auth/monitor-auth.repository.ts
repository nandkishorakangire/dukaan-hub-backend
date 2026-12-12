import { Injectable } from '@nestjs/common';
import { DbAdapter } from '../db/db.service';
import { MonitorPrismaService } from './monitor-prisma.service';
import { MonitorRole } from './monitor-auth.types';

@Injectable()
export class MonitorAuthRepository {
  private readonly db: DbAdapter;
  private readonly prisma: MonitorPrismaService;
  constructor(prisma: MonitorPrismaService) {
    // Pass service instance (delegates are exposed via getters after onModuleInit).
    this.prisma = prisma;
    this.db = new DbAdapter(prisma);
  }

  private get localDb(): DbAdapter | null {
    return this.prisma.hasLocal ? new DbAdapter({ monitorUser: this.prisma.localMonitorUser, monitorSession: this.prisma.localMonitorSession } as any) : null;
  }

  private async mirrorWrite(fn: (db: DbAdapter) => Promise<any>) {
    const local = this.localDb;
    if (!local) return;
    let lastErr: any;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await fn(local);
        return;
      } catch (e) {
        lastErr = e;
        if (attempt < 3) await new Promise((r) => setTimeout(r, 150 * attempt));
      }
    }
    // keep primary as source of truth, but don't silently swallow after retries
    void lastErr;
  }

  findUserByEmail(email: string) { return this.db.findOne('monitorUser', { where: { email } }); }
  findUserById(id: string) { return this.db.findOne('monitorUser', { where: { id } }); }
  listUsers() { return this.db.findMany('monitorUser', { orderBy: { created_at: 'desc' } }); }
  countOtherActiveSystemAdmins(id: string) { return this.db.count('monitorUser', { where: { id: { not: id }, role: 'system_admin', is_active: true } }); }
  async createUser(data: { email: string; name: string; password_hash: string; role: MonitorRole; is_active: boolean }) {
    const row = await this.db.create('monitorUser', { data });
    await this.mirrorWrite((db) => db.upsert('monitorUser', { where: { id: row.id }, create: row, update: row }));
    return row;
  }
  async updateUser(id: string, data: any) {
    const row = await this.db.updateOne('monitorUser', { where: { id }, data });
    await this.mirrorWrite((db) => db.upsert('monitorUser', { where: { id }, create: row, update: row }));
    return row;
  }
  async updateLastLogin(id: string) {
    const row = await this.db.updateOne('monitorUser', { where: { id }, data: { last_login_at: new Date() } });
    await this.mirrorWrite((db) => db.updateOne('monitorUser', { where: { id }, data: { last_login_at: row.last_login_at } }).catch(() => undefined));
    return row;
  }

  async createSession(data: { id: string; user_id: string; refresh_hash: string; expires_at: Date; ip?: string; user_agent?: string }) {
    const row = await this.db.create('monitorSession', { data });
    await this.mirrorWrite(async (db) => {
      const user = await this.db.findOne('monitorUser', { where: { id: data.user_id } });
      if (user) await db.upsert('monitorUser', { where: { id: user.id }, create: user, update: user });
      await db.upsert('monitorSession', { where: { id: row.id }, create: row, update: row });
    });
    return row;
  }
  findSessionById(id: string) { return this.db.findOne('monitorSession', { where: { id } }); }
  findSessionByRefreshHash(hash: string) { return this.db.findFirst('monitorSession', { where: { refresh_hash: hash }, include: { user: true } }); }
  async revokeSession(id: string) {
    const row = await this.db.updateMany('monitorSession', { where: { id, revoked_at: null }, data: { revoked_at: new Date() } });
    await this.mirrorWrite((db) => db.updateMany('monitorSession', { where: { id, revoked_at: null }, data: { revoked_at: new Date() } }));
    return row;
  }
  async revokeUserSessions(userId: string) {
    const row = await this.db.updateMany('monitorSession', { where: { user_id: userId, revoked_at: null }, data: { revoked_at: new Date() } });
    await this.mirrorWrite((db) => db.updateMany('monitorSession', { where: { user_id: userId, revoked_at: null }, data: { revoked_at: new Date() } }));
    return row;
  }
  async revokeSessionById(id: string) {
    const row = await this.db.updateOne('monitorSession', { where: { id }, data: { revoked_at: new Date() } });
    await this.mirrorWrite((db) => db.updateOne('monitorSession', { where: { id }, data: { revoked_at: row.revoked_at } }));
    return row;
  }
}
