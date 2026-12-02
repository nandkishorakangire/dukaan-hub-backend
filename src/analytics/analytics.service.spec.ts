import { Role } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { AnalyticsOverviewQueryDto } from './dto/analytics-query.dto';

describe('Analytics', () => {
  const service = new AnalyticsService();

  it('produces a deterministic report for the requested range', () => {
    const first = service.overview(30);
    const second = service.overview(30);

    expect(first.sample).toBe(true);
    expect(first.series).toHaveLength(30);
    expect(second.series).toEqual(first.series);
    expect(second.kpis).toEqual(first.kpis);
    expect(second.identity).toEqual(first.identity);
  });

  it('supports the longest range with a previous-period baseline', () => {
    const report = service.overview(90);

    expect(report.series).toHaveLength(90);
    expect(report.from < report.to).toBe(true);
    expect(report.kpis.previousRevenue).toBeGreaterThan(0);
    expect(report.breakdowns.platforms.length).toBeGreaterThan(0);
    expect(report.funnel.steps.length).toBeGreaterThan(0);
  });

  it('keeps the identity sample consistent with reinstall attribution', () => {
    const { identity, kpis } = service.overview(30);

    expect(identity.reinstallsObserved).toBeGreaterThan(0);
    expect(identity.appInstanceIds).toBe(kpis.activeUsers + identity.reinstallsObserved);
    expect(identity.unifiedUsers).toBe(identity.signedInUsers + identity.testerIds);
    expect(identity.unifiedUsers).toBeLessThan(identity.appInstanceIds);
  });

  it('restricts the overview to admins', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AnalyticsController.prototype.overview)).toEqual([
      Role.admin,
    ]);
  });

  it('accepts only supported ranges', async () => {
    const valid = plainToInstance(AnalyticsOverviewQueryDto, { days: '7' });
    expect(await validate(valid)).toHaveLength(0);

    const invalid = plainToInstance(AnalyticsOverviewQueryDto, { days: 14 });
    expect((await validate(invalid)).length).toBeGreaterThan(0);
  });
});
