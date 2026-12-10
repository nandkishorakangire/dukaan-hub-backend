import { SetMetadata } from '@nestjs/common';
import { MonitorRole } from './monitor-auth.types';

export const MONITOR_PUBLIC_KEY = 'monitorPublic';
export const MonitorPublic = () => SetMetadata(MONITOR_PUBLIC_KEY, true);

export const MONITOR_ROLES_KEY = 'monitorRoles';
export const MonitorRoles = (...roles: MonitorRole[]) => SetMetadata(MONITOR_ROLES_KEY, roles);
