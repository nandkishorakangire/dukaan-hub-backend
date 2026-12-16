import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { CustomPoliciesService, PolicySubject, evaluatePolicies } from './custom-policies.service';
import { deriveActivity } from '../audit/activity-audit.middleware';

const AMOUNT_KEYS = ['amount', 'total', 'total_amount', 'grand_total', 'price'];

function collectIds(value: unknown, out: string[], depth = 0): void {
  if (depth > 3 || out.length > 60) return;
  if (typeof value === 'string' || typeof value === 'number') {
    const s = String(value).trim();
    if (s) out.push(s);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectIds(item, out, depth + 1);
    return;
  }
  if (value && typeof value === 'object') {
    const v: any = value;
    for (const key of ['marketplace_id', 'marketplaceId', 'product_id', 'productId', 'service_id', 'serviceId', 'listing_id']) {
      if (typeof v[key] === 'string') out.push(v[key]);
    }
    if (Array.isArray(v.items)) {
      for (const item of v.items.slice(0, 50)) collectIds(item, out, depth + 1);
    }
  }
}

/** Builds the policy subject (actor/targets/amount) from a request. Exported for tests. */
export function extractPolicySubject(req: any): PolicySubject {
  const user: any = req?.user ?? req?.monitorUser;
  const actorId = user?.id ? String(user.id) : user?.sub ? String(user.sub) : undefined;
  const roles: string[] = [];
  if (user?.role) roles.push(String(user.role).toLowerCase());
  if (Array.isArray(user?.roles)) for (const r of user.roles) roles.push(String(r).toLowerCase());

  const path = String(req?.originalUrl || req?.url || '').split('?')[0];
  const segments = path.split('/').filter(Boolean);
  const afterSegment = (name: string): string | undefined => {
    const idx = segments.indexOf(name);
    return idx >= 0 && idx + 1 < segments.length ? segments[idx + 1] : undefined;
  };

  const fromBody: string[] = [];
  collectIds(req?.body, fromBody);
  const params: string[] = Object.values(req?.params || {}).filter((v): v is string => typeof v === 'string');

  const marketplaceIds = new Set<string>(params);
  const marketplacesSeg = afterSegment('marketplaces');
  if (marketplacesSeg) marketplaceIds.add(marketplacesSeg);
  for (const id of fromBody) marketplaceIds.add(id);

  const productIds = new Set<string>(fromBody);
  const productsSeg = afterSegment('products');
  if (productsSeg) productIds.add(productsSeg);

  const serviceIds = new Set<string>();
  for (const id of fromBody) serviceIds.add(id);
  if (segments.includes('service-bookings')) {
    for (const id of fromBody) serviceIds.add(id);
  }

  let amount: number | undefined;
  const body: any = req?.body;
  if (body && typeof body === 'object') {
    for (const key of AMOUNT_KEYS) {
      const raw = body[key];
      if (typeof raw === 'number' && Number.isFinite(raw)) { amount = raw; break; }
      if (typeof raw === 'string' && raw.trim() && Number.isFinite(Number(raw))) { amount = Number(raw); break; }
    }
  }

  return {
    actorId,
    actorRoles: roles,
    marketplaceIds: [...marketplaceIds].filter(Boolean),
    productIds: [...productIds].filter(Boolean),
    serviceIds: [...serviceIds].filter(Boolean),
    amount,
  };
}

/**
 * Enforces operator-managed custom policies (deny / amount-limit) scoped by
 * user, role, marketplace, product or service. No policies configured = pass.
 * Policy-store errors fail open (logged) so policy storage cannot take the
 * API down; IP blocking and global throttling still apply.
 */
@Injectable()
export class CustomPolicyGuard implements CanActivate {
  private readonly logger = new Logger(CustomPolicyGuard.name);

  constructor(private readonly policies: CustomPoliciesService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req: any = context.switchToHttp().getRequest();
    const path = String(req?.originalUrl || req?.url || '');
    // Never let a policy lock out policy management itself, and skip monitor
    // surfaces (monitor auth runs in a controller guard after this global
    // guard, so req.monitorUser is not populated yet; monitor mutations have
    // their own role guards + audit).
    if (path.includes('/monitor/') || path.includes('/admin/policies') || path.includes('/monitor/policies')) {
      return true;
    }
    try {
      const policies = (await this.policies.list()).filter((p) => p.enabled);
      if (!policies.length) return true;

      const method = String(req?.method || 'GET').toUpperCase();
      const action = deriveActivity(method, path, req?.params).action;
      const subject = extractPolicySubject(req);
      const violations = evaluatePolicies(policies, action, subject);
      if (violations.length) {
        const first = violations[0];
        throw new ForbiddenException(`Blocked by policy "${first.policy.name}": ${first.reason}`);
      }
      return true;
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      this.logger.warn(`Custom policy evaluation failed (allowing request): ${(err as Error)?.message || err}`);
      return true;
    }
  }
}
