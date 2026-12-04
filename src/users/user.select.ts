import { Prisma } from '@prisma/client';

/** Fields that are safe to expose on the wire. */
export const publicUserSelect = {
  id: true,
  name: true,
  first_name: true,
  middle_name: true,
  last_name: true,
  email: true,
  phone: true,
  role: true,
  roles: true,
  avatar_url: true,
  avatar_asset_id: true,
  is_disabled: true,
  disabled_at: true,
  created_at: true,
  updated_at: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;
