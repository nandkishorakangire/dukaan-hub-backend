import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { DbService } from '../db/db.service';

/**
 * In-app activity for the signed-in buyer/seller/admin: their own recorded
 * activity trail, usage summary and policy-effect denials (403s).
 * Admin-wide investigation remains on /admin/audit-logs.
 */
@ApiTags('activity')
@ApiBearerAuth()
@Controller('activity')
export class ActivityController {
  constructor(private readonly db: DbService) {}

  @Get('me')
  @ApiOperation({ summary: 'My recorded activity (paginated)' })
  async mine(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') pageRaw = '1',
    @Query('limit') limitRaw = '20',
  ) {
    const page = Math.max(1, Number(pageRaw) || 1);
    const limit = Math.min(100, Math.max(1, Number(limitRaw) || 20));
    const where = { actor_id: user.id };
    const [data, total] = await Promise.all([
      this.db.findMany('auditLog', {
        where,
        orderBy: { created_at: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.db.count('auditLog', { where }),
    ]);
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  @Get('me/usage')
  @ApiOperation({ summary: 'My usage summary: totals, failures, policy denials, top actions/entities' })
  async usage(@CurrentUser() user: AuthenticatedUser, @Query('days') daysRaw = '30') {
    const days = Math.min(90, Math.max(1, Math.floor(Number(daysRaw) || 30)));
    const actorId = user.id;
    const [summaryRows, actionRows, entityRows, denialRows] = await Promise.all([
      this.db.$queryRawUnsafe<any[]>(
        `SELECT COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE details->>'outcome' = 'failure')::int AS failures,
           COUNT(*) FILTER (WHERE details->>'status_code' = '403')::int AS denials
         FROM audit_logs
         WHERE actor_id = $1::uuid AND created_at >= now() - (CAST($2 AS integer) * interval '1 day')`,
        actorId,
        days,
      ),
      this.db.$queryRawUnsafe<any[]>(
        `SELECT action, COUNT(*)::int AS total
         FROM audit_logs
         WHERE actor_id = $1::uuid AND created_at >= now() - (CAST($2 AS integer) * interval '1 day')
         GROUP BY action ORDER BY total DESC LIMIT 10`,
        actorId,
        days,
      ),
      this.db.$queryRawUnsafe<any[]>(
        `SELECT entity_type, COUNT(*)::int AS total
         FROM audit_logs
         WHERE actor_id = $1::uuid AND created_at >= now() - (CAST($2 AS integer) * interval '1 day')
         GROUP BY entity_type ORDER BY total DESC LIMIT 10`,
        actorId,
        days,
      ),
      this.db.$queryRawUnsafe<any[]>(
        `SELECT action, entity_type, entity_id, created_at,
           details->>'path' AS path, details->>'status_code' AS status_code
         FROM audit_logs
         WHERE actor_id = $1::uuid AND created_at >= now() - (CAST($2 AS integer) * interval '1 day')
           AND details->>'status_code' = '403'
         ORDER BY created_at DESC LIMIT 10`,
        actorId,
        days,
      ),
    ]);
    const summary = summaryRows?.[0] || {};
    return {
      window_days: days,
      total: Number(summary.total ?? 0),
      failures: Number(summary.failures ?? 0),
      denials: Number(summary.denials ?? 0),
      by_action: (actionRows || []).map((r: any) => ({ action: r.action, total: Number(r.total ?? 0) })),
      by_entity_type: (entityRows || []).map((r: any) => ({ entity_type: r.entity_type, total: Number(r.total ?? 0) })),
      recent_denials: denialRows || [],
    };
  }
}
