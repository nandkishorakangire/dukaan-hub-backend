/**
 * One-time migration: convert legacy admin_role_assignments setting into first-class
 * finance/support roles on User.roles.
 *
 * Safe/idempotent: only adds missing roles; does not remove admin role.
 * Run in an env with DATABASE_URL configured:
 *   npx ts-node -r tsconfig-paths/register scripts/migrate-admin-role-assignments.ts
 */
import { PrismaClient, Role } from '@prisma/client';

const prisma = new PrismaClient();

type Assignment = { user_id?: string; email?: string; scope?: string };

async function main() {
  const row = await prisma.appSetting.findUnique({ where: { key: 'admin_role_assignments' } });
  if (!row?.value) {
    console.log('No admin_role_assignments setting found. Nothing to migrate.');
    return;
  }
  const parsed = JSON.parse(row.value);
  const list: Assignment[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.assignments) ? parsed.assignments : [];
  let updated = 0;
  for (const a of list) {
    const scope = a?.scope;
    if (scope !== 'finance' && scope !== 'support') continue;
    const role = scope as Role;
    const where = a.user_id ? { id: a.user_id } : a.email ? { email: a.email } : null;
    if (!where) continue;
    const user = await prisma.user.findFirst({ where: where as any });
    if (!user) {
      console.warn('User not found for assignment', a);
      continue;
    }
    const roles = Array.from(new Set([...(user.roles || []), Role.admin, role]));
    if (roles.length === (user.roles || []).length && (user.roles || []).includes(role)) continue;
    await prisma.user.update({ where: { id: user.id }, data: { roles } });
    console.log(`Updated ${user.email}: ${roles.join(',')}`);
    updated++;
  }
  console.log(`Done. Updated ${updated} users.`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(async () => { await prisma.$disconnect(); });
