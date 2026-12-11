# DB Adapter (ORM/ODM Swap Layer)

This project uses a single DB gateway/adapter so future ORM/ODM changes are isolated.

## Files (canonical)

- `src/db/prisma.service.ts`  
  Main Prisma/Nest lifecycle gateway (connect/disconnect/health). **ORM-specific bootstrap lives here.**
- `src/db/db.service.ts`  
  App-facing adapter (`DbService`) with familiar CRUD methods. **Preferred for service/repository code.**
- `src/db/database.module.ts`  
  Exports `PrismaService` and `DbService` globally (`DatabaseModule`; `PrismaModule` alias kept for compat).

Legacy compatibility:
- `src/prisma/prisma.service.ts`, `src/prisma/db.service.ts`, `src/prisma/prisma.module.ts` re-export from `src/db/*`.
- `src/prisma/` still contains Prisma-specific contract artifacts (`contract.json`, `contract.d.ts`).

## Why

- Avoid spreading ORM-specific query APIs across modules.
- Keep migration to another ORM/ODM low-risk (change adapter + gateway first, then module-specific edge cases).
- Keep developer learning curve low with familiar method names.

## Preferred Syntax (new code)

Inject `DbService`:

```ts
import { DbService } from '../db/db.service';

@Injectable()
export class ExampleService {
  constructor(private readonly db: DbService) {}
}
```

### Read

```ts
const user = await this.db.findOne('user', { where: { id } });
const userWithSelect = await this.db.findOne('user', { where: { id }, select: { id: true, email: true } });
const first = await this.db.findFirst('otpCode', { where: { phone }, orderBy: { created_at: 'desc' } });
const rows = await this.db.findMany('order', { where: { user_id: userId }, orderBy: { created_at: 'desc' }, take: 20, skip: 0 });
const total = await this.db.count('order', { where: { user_id: userId } });
```

### Create / Update / Delete

```ts
await this.db.create('refreshToken', { data: { user_id, token_hash, expires_at } });
await this.db.createMany('notification', { data: [{ ... }, { ... }] });

await this.db.updateOne('user', { where: { id }, data: { name: 'New Name' } });

const result = await this.db.updateMany('refreshToken', {
  where: { user_id: userId, revoked_at: null },
  data: { revoked_at: new Date() },
});
// result.count is available for Prisma-backed adapters

await this.db.upsert('appSetting', {
  where: { key: 'categories.enabled' },
  create: { key: 'categories.enabled', value: 'true' },
  update: { value: 'false' },
});

await this.db.deleteOne('marketplacePage', { where: { id } });
await this.db.deleteMany('otpCode', { where: { phone, purpose, consumed_at: null } });
```

## Transactions

Use adapter transaction passthrough:

```ts
const [rows, total] = await this.db.transaction([
  this.db.findMany('user', { where, skip: 0, take: 20 }),
  this.db.count('user', { where }),
]);
```

For callback/interactive transactions (ORM-specific today):

```ts
return this.db.transaction(async (tx: any) => {
  const owner = await tx.user.findUnique({ where: { email } });
  // ...
});
```

## Complex / ORM-specific cases (escape hatch)

When a query is too ORM-specific (nested writes, complex relations, raw SQL, vendor-specific operators):

```ts
return this.db.raw(async (client: any) => {
  return client.$queryRaw`SELECT 1`;
});
```

Adapter also exposes passthroughs for existing raw calls during migration:

```ts
await this.db.$queryRaw`SELECT 1`;
await this.db.$executeRaw`UPDATE ...`;
```

Guideline:
- Prefer normal adapter methods first.
- Use `raw(...)` only for edge cases.
- If a raw/complex pattern repeats, add a repository method (or adapter method) so services stay clean.

## Migration guidance (existing code)

Old (direct ORM/Prisma-coupled call shape in services):

```ts
this.prisma.refreshToken.updateMany({ where: { ... }, data: { ... } })
```

New (adapter call):

```ts
this.db.updateMany('refreshToken', { where: { ... }, data: { ... } })
```

### Notes

- `findOne` maps to `findUnique` for simple unique lookups; if `select/include/orderBy/skip/take/cursor` are present it uses `findFirst` for compatibility.
- Adapter args currently follow Prisma-like object shapes (`{ where, data, select, ... }`) to minimize migration risk. This is intentional during migration.
- For non-main Prisma clients (e.g. monitor DB), use `DbAdapter` directly with that client (see `monitor-auth.repository.ts`).

## Current migration status

- Migrated: `monitor-auth`, `users`, `auth`, `addresses`, `payment-methods`, `pages`, `categories`, `ads`, `audit`, `admin-personal`, `marketplaces`, `orders`, `products`, `disputes`, `notifications`, `uploads`, `payments`, `refunds`, `video-analytics`, `monitoring`, `settings`, `coupons`, `chat`, `health`, `realtime`, `monitor-tools`, payment gateways (`local`, `pay-later`, `razorpay`)
- Remaining: no direct ORM model-call sites (`this.prisma.<model>.*`) in `src/` outside adapter internals.  
  - `src/db/db.service.ts` keeps internal Prisma gateway delegation (`isHealthy()`), by design.
  - `src/admin-personal/admin-personal.service.ts` uses `AdminPersonalDbContext` for primary/replica/provider sync-control properties (not ORM model CRUD calls).
