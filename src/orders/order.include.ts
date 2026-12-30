import { Prisma } from '@prisma/client';

export const orderInclude = {
  items: { orderBy: [{ name: 'asc' }] },
  status_history: { orderBy: [{ created_at: 'asc' }] },
  marketplace: {
    select: {
      id: true,
      name: true,
      slug: true,
      logo_url: true,
      phone: true,
      owner_id: true,
      upi_id: true,
      seller_gstin: true,
      seller_state: true,
      payment_qr_url: true,
      accepts_cod: true,
      delivery_eta_minutes: true,
    },
  },
  buyer: { select: { id: true, name: true, avatar_url: true, phone: true } },
} satisfies Prisma.OrderInclude;

export type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;
