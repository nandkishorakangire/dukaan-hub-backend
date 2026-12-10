import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MonitorAuthService } from './monitor-auth.service';
import { MONITOR_PUBLIC_KEY, MONITOR_ROLES_KEY } from './monitor-auth.decorators';
import { MonitorRole } from './monitor-auth.types';

@Injectable()
export class MonitorAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: MonitorAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(MONITOR_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const header = String(req.headers?.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw new UnauthorizedException('Monitor authentication required');

    const user = await this.auth.verifyAccessToken(token);
    req.monitorUser = user;

    const roles = this.reflector.getAllAndOverride<MonitorRole[]>(MONITOR_ROLES_KEY, [context.getHandler(), context.getClass()]) || [];
    if (roles.length > 0 && !roles.includes(user.role)) {
      throw new ForbiddenException('Insufficient monitor role');
    }
    return true;
  }
}
