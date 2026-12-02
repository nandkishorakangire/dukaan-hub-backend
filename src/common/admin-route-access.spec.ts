import { ROLES_KEY } from './decorators/roles.decorator';
import { Role } from '@prisma/client';
import { AuditController } from '../audit/audit.controller';
import { AdminPaymentsController } from '../payments/payments.controller';
import { AdminUsersController, AdminEmailChangeController } from '../users/users.controller';
import { AdminCouponsController } from '../coupons/coupons.controller';
import { AdminMarketplacesController } from '../marketplaces/marketplaces.controller';
import { RefundsController } from '../refunds/refunds.controller';
import { DisputesController } from '../disputes/disputes.controller';

describe('Admin controller role guards', () => {
  it.each([
    ['AuditController', AuditController],
    ['AdminPaymentsController', AdminPaymentsController],
    ['AdminUsersController', AdminUsersController],
    ['AdminEmailChangeController', AdminEmailChangeController],
    ['AdminCouponsController', AdminCouponsController],
    ['AdminMarketplacesController', AdminMarketplacesController],
    ['RefundsController', RefundsController],
    ['DisputesController', DisputesController],
  ] as const)('%s requires admin role', (_name, controller) => {
    expect(Reflect.getMetadata(ROLES_KEY, controller)).toEqual([Role.admin]);
  });
});
