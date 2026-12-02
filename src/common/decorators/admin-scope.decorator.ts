import { SetMetadata } from '@nestjs/common';

export type AdminScope = 'all' | 'finance' | 'support';
export const ADMIN_SCOPES_KEY = 'admin_scopes';
export const AdminScopes = (...scopes: AdminScope[]) => SetMetadata(ADMIN_SCOPES_KEY, scopes);
