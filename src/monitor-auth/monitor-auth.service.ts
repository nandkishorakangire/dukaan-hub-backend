import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { MonitorAuthRepository } from './monitor-auth.repository';
import { MonitorPrismaService } from './monitor-prisma.service';
import { MonitorAuthUser, MonitorRole } from './monitor-auth.types';

type SafeUser = { id: string; email: string; name: string; role: MonitorRole; is_active: boolean; last_login_at: Date | null; created_at: Date; updated_at: Date };

function sha256(value: string) { return createHash('sha256').update(value).digest('hex'); }

@Injectable()
export class MonitorAuthService implements OnModuleInit {
  private readonly logger = new Logger(MonitorAuthService.name);

  constructor(
    private readonly repo: MonitorAuthRepository,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    // Ensure DB client is initialized before this service's onModuleInit.
    private readonly _monitorPrisma: MonitorPrismaService,
  ) {}

  async onModuleInit() {
    await this._monitorPrisma.ensureReady();
    await this.bootstrapSystemAdmin();
  }

  private jwtSecret() {
    const secret = this.config.get<string>('monitorAuth.jwtSecret') || '';
    if (!secret || secret === 'change-me-monitor-jwt') {
      this.logger.warn('MONITOR_JWT_SECRET is not set; monitor auth is using an insecure fallback secret.');
    }
    return secret || 'change-me-monitor-jwt';
  }

  private accessExpiresIn() { return this.config.get<string>('monitorAuth.jwtExpiresIn') || '30m'; }
  private refreshDays() { return Math.max(1, Number(this.config.get<number>('monitorAuth.refreshExpiresDays') ?? 7)); }

  private safeUser(u: any): SafeUser {
    return { id: u.id, email: u.email, name: u.name, role: u.role, is_active: u.is_active, last_login_at: u.last_login_at, created_at: u.created_at, updated_at: u.updated_at };
  }

  private async bootstrapSystemAdmin() {
    const email = (this.config.get<string>('monitorAuth.bootstrapSystemAdminEmail') || '').trim().toLowerCase();
    const password = this.config.get<string>('monitorAuth.bootstrapSystemAdminPassword') || '';
    const name = (this.config.get<string>('monitorAuth.bootstrapSystemAdminName') || 'System Admin').trim();
    if (!email || !password) return;
    const existing = await this.repo.findUserByEmail(email);
    if (existing) {
      this.logger.log(`Monitor bootstrap user already exists: ${email}`);
      return;
    }
    const password_hash = await bcrypt.hash(password, 12);
    await this.repo.createUser({ email, name, password_hash, role: 'system_admin', is_active: true });
    this.logger.warn(`Bootstrapped monitor system_admin: ${email}`);
  }

  async login(input: { email?: string; password?: string; ip?: string; userAgent?: string }) {
    const email = String(input.email || '').trim().toLowerCase();
    const password = String(input.password || '');
    if (!email || !password) throw new BadRequestException('email and password are required');

    const user = await this.repo.findUserByEmail(email);
    if (!user || !user.is_active) throw new UnauthorizedException('Invalid credentials');
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');

    await this.repo.updateLastLogin(user.id);
    const tokens = await this.issueTokens(user.id, user.email, user.name, user.role as MonitorRole, input.ip, input.userAgent);
    return { user: this.safeUser({ ...user, last_login_at: new Date() }), ...tokens };
  }

  private async issueTokens(userId: string, email: string, name: string, role: MonitorRole, ip?: string, userAgent?: string) {
    const sessionId = randomUUID();
    const payload: MonitorAuthUser = { sub: userId, email, name, role, sessionId };
    const accessToken = await this.jwt.signAsync(payload as any, { secret: this.jwtSecret(), expiresIn: this.accessExpiresIn() as any });
    const refreshToken = randomUUID() + '.' + randomUUID();
    const expiresAt = new Date(Date.now() + this.refreshDays() * 24 * 60 * 60 * 1000);
    await this.repo.createSession({ id: sessionId, user_id: userId, refresh_hash: sha256(refreshToken), expires_at: expiresAt, ip, user_agent: userAgent?.slice(0, 500) });
    return { accessToken, refreshToken, expiresIn: this.accessExpiresIn(), sessionId };
  }

  async verifyAccessToken(token: string): Promise<MonitorAuthUser> {
    try {
      const payload = await this.jwt.verifyAsync(token, { secret: this.jwtSecret() });
      const user = await this.repo.findUserById(payload.sub);
      if (!user || !user.is_active) throw new UnauthorizedException('Monitor user is inactive');
      if (payload.sessionId) {
        const session = await this.repo.findSessionById(payload.sessionId);
        if (!session || session.revoked_at || session.expires_at < new Date() || session.user_id !== user.id) {
          throw new UnauthorizedException('Monitor session is invalid');
        }
      }
      return { sub: user.id, email: user.email, name: user.name, role: user.role as MonitorRole, sessionId: payload.sessionId };
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid or expired monitor token');
    }
  }

  async refresh(input: { refreshToken?: string; ip?: string; userAgent?: string }) {
    const refreshToken = String(input.refreshToken || '');
    if (!refreshToken) throw new BadRequestException('refreshToken is required');
    const hash = sha256(refreshToken);
    const session = await this.repo.findSessionByRefreshHash(hash);
    if (!session || session.revoked_at || session.expires_at < new Date()) throw new UnauthorizedException('Invalid refresh token');
    if (!session.user.is_active) throw new UnauthorizedException('Monitor user is inactive');
    await this.repo.revokeSessionById(session.id);
    return this.issueTokens(session.user.id, session.user.email, session.user.name, session.user.role as MonitorRole, input.ip, input.userAgent);
  }

  async logout(sessionId: string) {
    await this.repo.revokeSession(sessionId);
    return { ok: true };
  }

  async me(userId: string) {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new UnauthorizedException('Monitor user not found');
    return this.safeUser(user);
  }

  async listUsers() {
    const users = await this.repo.listUsers();
    return users.map((u: any) => this.safeUser(u));
  }

  async createUser(actor: MonitorAuthUser, input: { email?: string; name?: string; password?: string; role?: MonitorRole }) {
    this.assertSystemAdmin(actor);
    const email = String(input.email || '').trim().toLowerCase();
    const name = String(input.name || '').trim();
    const password = String(input.password || '');
    const role = (input.role === 'system_admin' ? 'system_admin' : 'admin') as MonitorRole;
    if (!email || !name || password.length < 8) throw new BadRequestException('email, name, and password (min 8 chars) are required');
    const exists = await this.repo.findUserByEmail(email);
    if (exists) throw new ConflictException('Monitor user already exists');
    const password_hash = await bcrypt.hash(password, 12);
    const user = await this.repo.createUser({ email, name, password_hash, role, is_active: true });
    return this.safeUser(user);
  }

  async updateUser(actor: MonitorAuthUser, id: string, input: { name?: string; role?: MonitorRole; isActive?: boolean; password?: string }) {
    this.assertSystemAdmin(actor);
    const user = await this.repo.findUserById(id);
    if (!user) throw new BadRequestException('Monitor user not found');
    if (user.id === actor.sub && input.isActive === false) throw new BadRequestException('You cannot disable your own account');
    if (user.id === actor.sub && input.role === 'admin') throw new BadRequestException('You cannot demote your own system_admin account');

    const nextRole = (input.role === 'admin' || input.role === 'system_admin') ? input.role : user.role;
    const nextActive = typeof input.isActive === 'boolean' ? input.isActive : user.is_active;
    const removesSystemAdmin = user.role === 'system_admin' && (nextRole !== 'system_admin' || nextActive === false);
    if (removesSystemAdmin) {
      const otherActiveSystemAdmins = await this.repo.countOtherActiveSystemAdmins(user.id);
      if (otherActiveSystemAdmins === 0) {
        throw new BadRequestException('Cannot demote/disable the last active system_admin');
      }
    }

    const data: any = {};
    if (typeof input.name === 'string' && input.name.trim()) data.name = input.name.trim();
    if (input.role === 'admin' || input.role === 'system_admin') data.role = input.role;
    if (typeof input.isActive === 'boolean') data.is_active = input.isActive;
    if (typeof input.password === 'string' && input.password) {
      if (input.password.length < 8) throw new BadRequestException('password must be at least 8 chars');
      data.password_hash = await bcrypt.hash(input.password, 12);
    }
    const updated = await this.repo.updateUser(id, data);
    if (data.is_active === false || data.password_hash) {
      await this.repo.revokeUserSessions(id);
    }
    return this.safeUser(updated);
  }

  private assertSystemAdmin(actor: MonitorAuthUser) {
    if (actor.role !== 'system_admin') throw new ForbiddenException('System admin role required');
  }
}
