import { Injectable } from '@nestjs/common';
import { DbAdapter } from '../db/db.service';
import { MonitorPrismaService } from './monitor-prisma.service';
import { MonitorRole } from './monitor-auth.types';

@Injectable()
export class MonitorAuthRepository {
  private readonly db: DbAdapter;
  constructor(prisma: MonitorPrismaService) {
    // Pass service instance (delegates are exposed via getters after onModuleInit).
    this.db = new DbAdapter(prisma);
  }

  findUserByEmail(email: string) { return this.db.findOne('monitorUser', { where: { email } }); }
  findUserById(id: string) { return this.db.findOne('monitorUser', { where: { id } }); }
  listUsers() { return this.db.findMany('monitorUser', { orderBy: { created_at: 'desc' } }); }
  countOtherActiveSystemAdmins(id: string) { return this.db.count('monitorUser', { where: { id: { not: id }, role: 'system_admin', is_active: true } }); }
  createUser(data: { email: string; name: string; password_hash: string; role: MonitorRole; is_active: boolean }) { return this.db.create('monitorUser', { data }); }
  updateUser(id: string, data: any) { return this.db.updateOne('monitorUser', { where: { id }, data }); }
  updateLastLogin(id: string) { return this.db.updateOne('monitorUser', { where: { id }, data: { last_login_at: new Date() } }); }

  createSession(data: { id: string; user_id: string; refresh_hash: string; expires_at: Date; ip?: string; user_agent?: string }) {
    return this.db.create('monitorSession', { data });
  }
  findSessionById(id: string) { return this.db.findOne('monitorSession', { where: { id } }); }
  findSessionByRefreshHash(hash: string) { return this.db.findFirst('monitorSession', { where: { refresh_hash: hash }, include: { user: true } }); }
  revokeSession(id: string) { return this.db.updateMany('monitorSession', { where: { id, revoked_at: null }, data: { revoked_at: new Date() } }); }
  revokeUserSessions(userId: string) { return this.db.updateMany('monitorSession', { where: { user_id: userId, revoked_at: null }, data: { revoked_at: new Date() } }); }
  revokeSessionById(id: string) { return this.db.updateOne('monitorSession', { where: { id }, data: { revoked_at: new Date() } }); }
}
