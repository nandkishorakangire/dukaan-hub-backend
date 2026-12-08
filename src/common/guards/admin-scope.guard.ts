import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasRole, isAdmin, isFullAdmin } from '../types/authenticated-user';
import { Role } from '@prisma/client';
import { SettingsService } from '../../settings/settings.service';
import { ADMIN_SCOPES_KEY, AdminScope } from '../decorators/admin-scope.decorator';

function resolveAdminScope(assignmentsRaw: string | undefined, userId: string, email?: string | null): AdminScope {
  if (!assignmentsRaw) return 'all';
  try {
    const parsed = JSON.parse(assignmentsRaw);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.assignments) ? parsed.assignments : [];
    const match = list.find((a: any) => a?.user_id === userId || (a?.email && email && a.email === email));
    const scope = match?.scope;
    if (scope === 'finance') return 'finance';
    if (scope === 'support') return 'support';
    return 'all';
  } catch {
    return 'all';
  }
}

@Injectable()
export class AdminScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly settings: SettingsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<AdminScope[]>(ADMIN_SCOPES_KEY, [context.getHandler(), context.getClass()]);
    if (!required || required.length === 0) return true;
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<{ user?: any }>();
    const user = request.user;
    if (!user) return false;
    if (!isAdmin(user)) return true; // non-admin roles handled by RolesGuard/controller logic

    // A full admin retains all permissions when additive scoped roles are present.
    if (isFullAdmin(user)) return true;

    // First-class finance/support roles take precedence over legacy assignments.
    let scope: AdminScope = 'all';
    if (hasRole(user, ('finance' as Role))) scope = 'finance';
    else if (hasRole(user, ('support' as Role))) scope = 'support';
    else {
      const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
      scope = resolveAdminScope(cfg.admin_role_assignments, user.id, user.email);
    }

    if (scope === 'all') return true;
    if (required.includes(scope)) return true;
    throw new ForbiddenException('Admin scope does not permit this action');
  }
}
