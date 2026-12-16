function normalizeAuditValue(field: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (field === 'price' || field === 'mrp') {
    const n = Number(value as any);
    return Number.isFinite(n) ? n : value;
  }
  return value;
}

/**
 * Builds an explicit before→after diff for the fields actually present in a
 * PATCH dto, for dispute/investigation evidence in audit_logs
 * (e.g. duration_minutes 60→120, delivery_eta_minutes, price, is_active).
 */
export function auditFieldChanges(
  before: Record<string, unknown> | null | undefined,
  dto: Record<string, unknown> | null | undefined,
  fields: string[],
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  if (!before || !dto) return changes;
  for (const field of fields) {
    if (dto[field] === undefined) continue;
    const from = normalizeAuditValue(field, before[field]);
    const to = normalizeAuditValue(field, dto[field]);
    if (String(from) !== String(to)) changes[field] = { from, to };
  }
  return changes;
}
