import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DbService } from '../db/db.service';

export type PolicyScopeType = 'global' | 'user' | 'role' | 'marketplace' | 'product' | 'service';
export type PolicyEffect = 'deny' | 'limit';

export interface CustomPolicy {
  id: string;
  name: string;
  enabled: boolean;
  /** e.g. "order.*", "order.status.update", "payment.create", "*" */
  action_pattern: string;
  effect: PolicyEffect;
  scope_type: PolicyScopeType;
  /** user ids / role names / marketplace ids / product ids / service ids depending on scope_type */
  scope_ids: string[];
  max_amount?: number;
  min_amount?: number;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface PolicySubject {
  actorId?: string;
  actorRoles: string[];
  marketplaceIds: string[];
  productIds: string[];
  serviceIds: string[];
  amount?: number;
}

export interface PolicyViolation {
  policy: CustomPolicy;
  reason: string;
}

export const CUSTOM_POLICIES_SETTING_KEY = 'custom_access_policies';
const CACHE_TTL_MS = 30_000;
const SCOPE_TYPES: PolicyScopeType[] = ['global', 'user', 'role', 'marketplace', 'product', 'service'];

/** Segment-wise wildcard match: "*" = one segment, trailing ".*" = prefix. */
export function actionMatchesPolicy(pattern: string, action: string): boolean {
  const p = pattern.trim().toLowerCase();
  const a = action.trim().toLowerCase();
  if (p === '*') return true;
  const pSegs = p.split('.');
  const aSegs = a.split('.');
  for (let i = 0; i < pSegs.length; i++) {
    if (pSegs[i] === '*') {
      // A trailing wildcard matches the rest of the action.
      if (i === pSegs.length - 1) return aSegs.length >= i;
      if (aSegs[i] === undefined) return false;
      continue;
    }
    if (pSegs[i] !== aSegs[i]) return false;
  }
  return pSegs.length === aSegs.length;
}

function scopeMatches(policy: CustomPolicy, subject: PolicySubject): boolean {
  const ids = policy.scope_ids.map((s) => s.toLowerCase());
  switch (policy.scope_type) {
    case 'global':
      return true;
    case 'user':
      return !!subject.actorId && ids.includes(subject.actorId.toLowerCase());
    case 'role':
      return subject.actorRoles.some((r) => ids.includes(r.toLowerCase()));
    case 'marketplace':
      return subject.marketplaceIds.some((id) => ids.includes(id.toLowerCase()));
    case 'product':
      return subject.productIds.some((id) => ids.includes(id.toLowerCase()));
    case 'service':
      return subject.serviceIds.some((id) => ids.includes(id.toLowerCase()));
    default:
      return false;
  }
}

/** Returns violations (deny hits and amount-limit breaches) for enabled policies. */
export function evaluatePolicies(policies: CustomPolicy[], action: string, subject: PolicySubject): PolicyViolation[] {
  const violations: PolicyViolation[] = [];
  for (const policy of policies) {
    if (!policy.enabled) continue;
    if (!actionMatchesPolicy(policy.action_pattern, action)) continue;
    if (!scopeMatches(policy, subject)) continue;
    if (policy.effect === 'deny') {
      violations.push({ policy, reason: `Action "${action}" is denied for this ${policy.scope_type}` });
      continue;
    }
    if (subject.amount !== undefined) {
      if (policy.max_amount !== undefined && subject.amount > policy.max_amount) {
        violations.push({ policy, reason: `Amount ${subject.amount} exceeds limit ${policy.max_amount} for "${action}"` });
      } else if (policy.min_amount !== undefined && subject.amount < policy.min_amount) {
        violations.push({ policy, reason: `Amount ${subject.amount} is below minimum ${policy.min_amount} for "${action}"` });
      }
    }
  }
  return violations;
}

function parsePolicies(raw: unknown): CustomPolicy[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p) => p && typeof p.id === 'string' && typeof p.action_pattern === 'string');
  } catch {
    return [];
  }
}

function validatePolicyInput(input: any): Omit<CustomPolicy, 'id' | 'created_at' | 'updated_at'> {
  const name = String(input?.name || '').trim().slice(0, 120);
  if (!name) throw new BadRequestException('Policy name is required');
  const actionPattern = String(input?.action_pattern || input?.actionPattern || '').trim().toLowerCase();
  if (!actionPattern || !/^[a-z0-9_.*-]+$/.test(actionPattern)) {
    throw new BadRequestException('action_pattern is required (letters, digits, ".", "_", "-", "*" only)');
  }
  const effect: PolicyEffect = input?.effect === 'limit' ? 'limit' : input?.effect === 'deny' ? 'deny' : (() => { throw new BadRequestException('effect must be "deny" or "limit"'); })();
  const scopeTypeRaw = String(input?.scope_type || input?.scopeType || 'global').toLowerCase();
  if (!SCOPE_TYPES.includes(scopeTypeRaw as PolicyScopeType)) {
    throw new BadRequestException(`scope_type must be one of: ${SCOPE_TYPES.join(', ')}`);
  }
  const scopeType = scopeTypeRaw as PolicyScopeType;
  const scopeIdsRaw = input?.scope_ids ?? input?.scopeIds ?? [];
  if (!Array.isArray(scopeIdsRaw) || scopeIdsRaw.length > 200) {
    throw new BadRequestException('scope_ids must be an array of at most 200 id values');
  }
  const scopeIds = scopeIdsRaw.map((v: unknown) => String(v).trim()).filter(Boolean);
  if (scopeType !== 'global' && scopeIds.length === 0) {
    throw new BadRequestException(`scope_ids is required for scope_type "${scopeType}"`);
  }
  const maxAmount = input?.max_amount !== undefined && input?.max_amount !== null && input?.max_amount !== '' ? Number(input.max_amount) : undefined;
  const minAmount = input?.min_amount !== undefined && input?.min_amount !== null && input?.min_amount !== '' ? Number(input.min_amount) : undefined;
  if (maxAmount !== undefined && (!Number.isFinite(maxAmount) || maxAmount < 0)) throw new BadRequestException('max_amount must be a non-negative number');
  if (minAmount !== undefined && (!Number.isFinite(minAmount) || minAmount < 0)) throw new BadRequestException('min_amount must be a non-negative number');
  if (maxAmount !== undefined && minAmount !== undefined && maxAmount < minAmount) throw new BadRequestException('max_amount must be >= min_amount');
  return {
    name,
    enabled: input?.enabled !== false,
    action_pattern: actionPattern,
    effect,
    scope_type: scopeType,
    scope_ids: scopeIds,
    max_amount: maxAmount,
    min_amount: minAmount,
  };
}

/**
 * Operator-managed custom access policies stored in app settings.
 * Empty by default (no behaviour change); cached 30s and refreshed on write.
 */
@Injectable()
export class CustomPoliciesService {
  private cache: CustomPolicy[] | null = null;
  private cacheExpiresAt = 0;

  constructor(private readonly db: DbService) {}

  async list(force = false): Promise<CustomPolicy[]> {
    if (!force && this.cache && Date.now() < this.cacheExpiresAt) return this.cache;
    const rows = await this.db.findMany('appSetting', { where: { key: CUSTOM_POLICIES_SETTING_KEY } }).catch(() => []);
    const row = (rows as any[])?.find((r) => r?.key === CUSTOM_POLICIES_SETTING_KEY);
    this.cache = parsePolicies(row?.value);
    this.cacheExpiresAt = Date.now() + CACHE_TTL_MS;
    return this.cache;
  }

  async create(input: any, createdBy?: string): Promise<CustomPolicy> {
    const fields = validatePolicyInput(input);
    const now = new Date().toISOString();
    const policy: CustomPolicy = { ...fields, id: randomUUID(), created_at: now, updated_at: now, created_by: createdBy };
    const next = [...(await this.list(true)), policy];
    await this.persist(next);
    return policy;
  }

  async update(id: string, input: any): Promise<CustomPolicy> {
    const policies = await this.list(true);
    const existing = policies.find((p) => p.id === id);
    if (!existing) throw new NotFoundException(`Policy not found: ${id}`);
    const merged = { ...existing, ...input, id: existing.id };
    const fields = validatePolicyInput(merged);
    const updated: CustomPolicy = { ...existing, ...fields, updated_at: new Date().toISOString() };
    await this.persist(policies.map((p) => (p.id === id ? updated : p)));
    return updated;
  }

  async setEnabled(id: string, enabled: boolean): Promise<CustomPolicy> {
    const policies = await this.list(true);
    const existing = policies.find((p) => p.id === id);
    if (!existing) throw new NotFoundException(`Policy not found: ${id}`);
    const updated = { ...existing, enabled, updated_at: new Date().toISOString() };
    await this.persist(policies.map((p) => (p.id === id ? updated : p)));
    return updated;
  }

  async remove(id: string): Promise<CustomPolicy[]> {
    const policies = await this.list(true);
    if (!policies.some((p) => p.id === id)) throw new NotFoundException(`Policy not found: ${id}`);
    const next = policies.filter((p) => p.id !== id);
    await this.persist(next);
    return next;
  }

  private async persist(policies: CustomPolicy[]): Promise<void> {
    const value = JSON.stringify(policies);
    await this.db.upsert('appSetting', {
      where: { key: CUSTOM_POLICIES_SETTING_KEY },
      create: { key: CUSTOM_POLICIES_SETTING_KEY, value },
      update: { value },
    });
    this.cache = policies;
    this.cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  }
}
