import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AuthenticatedUser, hasRole, isAdmin } from '../types/authenticated-user';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // Socket.IO handlers carry their own authorization checks in the gateway.
    if (context.getType() !== 'http') return true;

    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) return false;
    const adminGroup = isAdmin(user);
    if (adminGroup && required.some((r) => r === Role.admin || r === ('finance' as Role) || r === ('support' as Role))) return true;
    return adminGroup || required.some((role) => hasRole(user, role));
  }
}
