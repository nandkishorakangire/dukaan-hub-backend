// Must stay first: registers error tracking + OpenTelemetry instrumentation
// before Nest (or any instrumented dependency) is imported.
import './telemetry/instrument';

import { ensureDatabaseUrlEnv } from './config/database-url';
ensureDatabaseUrlEnv();

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { AppModule } from './app.module';
import { ROUTES } from './common/constants/routes';
import {
  listDocs,
  readDoc,
  renderDocPage,
  renderDocsIndexPage,
  renderMarkdown,
} from './docs/docs-book';
import { requestContext } from './common/request-context';
import { captureException, shutdownTelemetry } from './telemetry/telemetry';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });

  const config = app.get(ConfigService);
  const port = config.get<number>('port') ?? 4000;
  // Needed for req.ip (rate limits, IP-bound manifest tokens) to be the client
  // address behind a load balancer. Keep false when the app is directly exposed.
  app.set('trust proxy', config.get('trustProxy') ?? false);
  app.disable('x-powered-by');
  const configuredLocalRoot = (config.get<string>('storage.localRoot') ?? '').trim();
  const resolveWritableRoot = (preferred: string): string => {
    const candidates = [preferred, resolve(tmpdir(), 'dukaanhub-storage')];
    for (const candidate of candidates) {
      try {
        mkdirSync(candidate, { recursive: true });
        const probe = join(candidate, `.write-probe-${process.pid}-${Date.now()}`);
        writeFileSync(probe, 'ok');
        unlinkSync(probe);
        if (candidate !== preferred) {
          console.warn(
            `[bootstrap] Storage root "${preferred}" is not writable; falling back to "${candidate}"`,
          );
        }
        return candidate;
      } catch {
        // try next
      }
    }
    console.warn(`[bootstrap] No writable storage root found; using "${preferred}"`);
    return preferred;
  };

  const storageRoot = resolveWritableRoot(resolve(configuredLocalRoot || process.cwd()));
  const uploadDir = resolve(storageRoot, config.get<string>('uploadDir') ?? 'uploads');
  const publicMediaDir = resolve(storageRoot, 'public', 'media');
  const publicAssetsDir = resolve(storageRoot, 'public', 'assets');
  const filesDir = resolve(storageRoot, 'files');
  const corsOrigins = config.get<string[]>('corsOrigins') ?? ['*'];

  for (const dir of [uploadDir, publicMediaDir, publicAssetsDir, filesDir]) {
    try {
      mkdirSync(dir, { recursive: true });
    } catch (err: any) {
      if (err?.code !== 'EEXIST') {
        console.warn(`[bootstrap] Could not create directory "${dir}": ${err?.message || err}`);
      }
    }
  }

  app.setGlobalPrefix(ROUTES.apiBase.replace(/^\//, ''), {
    exclude: [
      ROUTES.metrics.replace(/^\//, ''),
      ROUTES.health.replace(/^\//, ''),
      ROUTES.readyz.replace(/^\//, ''),
      ROUTES.livez.replace(/^\//, ''),
      'webhooks/v1/{*path}',
      'webhooks/v1',
      'realtime/v1/{*path}',
      'realtime/v1',
      'internal/v1/{*path}',
      'internal/v1',
    ],
  });

  // Strict CSP for API responses. Dashboard and Swagger UI need inline scripts/styles.
  const apiHelmet = helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } });
  const docsHelmet = helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'script-src': ["'self'", "'unsafe-inline'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'https:'],
      },
    },
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingRequestId =
      typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : '';
    const safeIncomingId = incomingRequestId
      .trim()
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .slice(0, 128);
    const requestId = safeIncomingId || randomUUID();
    res.setHeader('x-request-id', requestId);
    requestContext.run({ requestId }, next);
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    const relaxed = req.path.startsWith(ROUTES.monitor) || req.path.startsWith(ROUTES.docs);
    (relaxed ? docsHelmet : apiHelmet)(req, res, next);
  });

  app.enableCors((req: Request, callback) => {
    const path = req.path || '';
    // /api/v1/public/* is reserved for intentional public/embed APIs: no CORS.
    if (path.startsWith(`${ROUTES.publicApiBase}/`)) {
      return callback(null, { origin: false });
    }
    // Health/ops special cases are public non-CORS endpoints.
    if (([ROUTES.health, ROUTES.readyz, ROUTES.livez, ROUTES.metrics] as string[]).includes(path)) {
      return callback(null, { origin: false });
    }
    const origin = corsOrigins.includes('*') ? true : corsOrigins;
    callback(null, { origin, credentials: true });
  });
  app.useStaticAssets(publicMediaDir, { prefix: `${ROUTES.publicMedia}/` });
  app.useStaticAssets(publicAssetsDir, { prefix: `${ROUTES.publicAssets}/` });
  app.useStaticAssets(filesDir, { prefix: `${ROUTES.files}/` });
  app.enableShutdownHooks();

  // Serve the statically exported Next.js dashboard at /monitor/.
  const dashboardDir = resolve(process.cwd(), 'monitor-ui/out');
  if (existsSync(resolve(dashboardDir, 'index.html'))) {
    app.use('/monitor', (req: Request, res: Response, next: NextFunction) => {
      if (req.originalUrl === '/monitor') {
        res.redirect(302, '/monitor/');
        return;
      }
      next();
    });
    app.useStaticAssets(dashboardDir, { prefix: `${ROUTES.monitor}/` });
  } else {
    new Logger('Bootstrap').warn(
      'Dashboard not built - run `npm run build:dashboard` to enable /monitor',
    );
  }

  const apiDocument = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('DukaanHub API Docs')
      .setDescription(
        'Main REST API documentation for DukaanHub: storefronts, catalog, orders, payments, chat, pages, ads and platform services.',
      )
      .setVersion('1.0.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
      .addServer(ROUTES.apiBase)
      .build(),
  );

  const webhookDocument = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('DukaanHub Webhook Docs')
      .setDescription(
        'Inbound webhook endpoints received and processed by DukaanHub. Provider callbacks are under /webhooks/v1/*.',
      )
      .setVersion('1.0.0')
      .addServer('/')
      .build(),
  );

  const eventsDocument = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('DukaanHub Events Docs')
      .setDescription('Realtime Socket.IO events and event-related endpoints exposed by DukaanHub.')
      .setVersion('1.0.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
      .addServer('/')
      .build(),
  );

  const filterDocument = (
    source: any,
    predicate: (path: string, methods: any) => boolean,
    mutate?: (doc: any) => void,
  ) => {
    const doc = JSON.parse(JSON.stringify(source));
    const paths: Record<string, any> = {};
    for (const [path, methods] of Object.entries<any>(doc.paths ?? {})) {
      if (predicate(path, methods)) paths[path] = methods;
    }
    doc.paths = paths;
    const usedTags = new Set<string>();
    for (const methods of Object.values<any>(paths)) {
      for (const op of Object.values<any>(methods)) {
        for (const tag of op?.tags ?? []) usedTags.add(tag);
      }
    }
    if (Array.isArray(doc.tags)) doc.tags = doc.tags.filter((t: any) => usedTags.has(t?.name));
    mutate?.(doc);
    return doc;
  };

  const isWebhookPath = (path: string) => /webhook/i.test(path);
  const isEventPath = (path: string) =>
    /\/events\b/i.test(path) ||
    /webhook-events/i.test(path) ||
    /socket\.io/i.test(path) ||
    /realtime/i.test(path);

  const webhookDoc = filterDocument(
    webhookDocument,
    (path) => isWebhookPath(path),
    (doc) => {
      doc.servers = [{ url: '/' }];
    },
  );

  const socketEvent = (
    name: string,
    direction: 'server->client' | 'client->server',
    summary: string,
    description: string,
    payload: any = { type: 'object', additionalProperties: true },
  ) => ({
    post: {
      tags: ['Socket.IO Events'],
      summary: `[${direction}] ${name}`,
      description: `${summary}\n\n${description}\n\n**Transport:** Socket.IO at path \`/realtime/v1/socket.io\`.`,
      requestBody: {
        required: false,
        content: { 'application/json': { schema: payload } },
      },
      responses: { '200': { description: 'Socket.IO event (documentation only)' } },
    },
  });

  const eventsDoc = filterDocument(
    eventsDocument,
    (path) => isEventPath(path),
    (doc) => {
      doc.servers = [{ url: '/' }];
      doc.paths['/realtime/v1/socket.io'] = {
        get: {
          tags: ['Socket.IO Events'],
          summary: 'Socket.IO realtime connection',
          description:
            'Connect using Socket.IO client with path `/realtime/v1/socket.io`. Auth token can be sent in `auth.token` or `Authorization: Bearer <token>` header during handshake.',
          responses: {
            '101': { description: 'WebSocket upgrade / Socket.IO handshake' },
          },
        },
      };

      Object.assign(doc.paths, {
        '/realtime/v1/socket.io/events/authenticated': socketEvent(
          'authenticated',
          'server->client',
          'Emitted after a valid handshake token is verified.',
          'Client receives authenticated user identity.',
          {
            type: 'object',
            properties: {
              id: { type: 'string' },
              role: { type: 'string' },
              roles: { type: 'array', items: { type: 'string' } },
            },
          },
        ),
        '/realtime/v1/socket.io/events/unauthorized': socketEvent(
          'unauthorized',
          'server->client',
          'Emitted when handshake token is invalid/expired.',
          'Client is disconnected after this event.',
          { type: 'object', properties: { message: { type: 'string' } } },
        ),
        '/realtime/v1/socket.io/events/marketplace:join': socketEvent(
          'marketplace:join',
          'client->server',
          'Join a marketplace room for public storefront updates.',
          'Room: `marketplace:<marketplace_id>`.',
          {
            type: 'object',
            properties: { marketplace_id: { type: 'string' } },
            required: ['marketplace_id'],
          },
        ),
        '/realtime/v1/socket.io/events/marketplace:leave': socketEvent(
          'marketplace:leave',
          'client->server',
          'Leave a marketplace room.',
          'Room: `marketplace:<marketplace_id>`.',
          { type: 'object', properties: { marketplace_id: { type: 'string' } } },
        ),
        '/realtime/v1/socket.io/events/order:join': socketEvent(
          'order:join',
          'client->server',
          'Join an order room (buyer, marketplace owner, or admin).',
          'Requires authenticated socket. Room: `order:<order_id>`.',
          { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] },
        ),
        '/realtime/v1/socket.io/events/order:leave': socketEvent(
          'order:leave',
          'client->server',
          'Leave an order room.',
          'Room: `order:<order_id>`.',
          { type: 'object', properties: { order_id: { type: 'string' } } },
        ),
        '/realtime/v1/socket.io/events/chat:typing': socketEvent(
          'chat:typing',
          'client->server',
          'Send typing indicator to an order chat room.',
          'Also emitted server->client to other participants in the same order room.',
          {
            type: 'object',
            properties: { order_id: { type: 'string' }, typing: { type: 'boolean' } },
            required: ['order_id'],
          },
        ),
        '/realtime/v1/socket.io/events/order:update': socketEvent(
          'order:update',
          'server->client',
          'Order status/details updated.',
          'Emitted to `order:<orderId>` and `user:<participantId>` rooms.',
        ),
        '/realtime/v1/socket.io/events/marketplace:update': socketEvent(
          'marketplace:update',
          'server->client',
          'Marketplace/storefront updated.',
          'Emitted to `marketplace:<id>` and `public` rooms.',
        ),
        '/realtime/v1/socket.io/events/product:stock': socketEvent(
          'product:stock',
          'server->client',
          'Product stock/availability changed.',
          'Emitted to `marketplace:<marketplaceId>` room.',
        ),
        '/realtime/v1/socket.io/events/notification:new': socketEvent(
          'notification:new',
          'server->client',
          'New notification for a user or public broadcast.',
          'Emitted to `user:<userId>` or `public` depending on notification type.',
        ),
        '/realtime/v1/socket.io/events/chat:message': socketEvent(
          'chat:message',
          'server->client',
          'New chat message in an order conversation.',
          'Emitted to `order:<orderId>` room.',
        ),
        '/realtime/v1/socket.io/events/app-update': socketEvent(
          'app-update',
          'server->client',
          'Client policy/app update broadcast.',
          'Emitted to `public` room when app update policy is pushed.',
        ),
      });

      doc.tags = [
        ...(doc.tags ?? []).filter((t: any) => t?.name !== 'Realtime Events'),
        {
          name: 'Socket.IO Events',
          description:
            'Socket.IO realtime events. Connection path: `/realtime/v1/socket.io`. Rooms: `user:<id>`, `marketplace:<id>`, `order:<id>`, `public`.',
        },
      ];
    },
  );

  app.getHttpAdapter().get('/docs', (_req: any, res: any) => {
    res.type('html').send(renderDocsIndexPage(listDocs()));
  });

  app.getHttpAdapter().get('/docs/view', (req: any, res: any) => {
    const docPath = String(req.query?.doc || '');
    const doc = readDoc(docPath);
    if (!doc) {
      res
        .status(404)
        .type('html')
        .send(
          renderDocPage(
            'Not found',
            '<h1>Not found</h1><p>That document does not exist.</p>',
            listDocs(),
          ),
        );
      return;
    }
    res
      .type('html')
      .send(renderDocPage(docPath, renderMarkdown(doc.markdown), listDocs(), docPath));
  });

  SwaggerModule.setup(ROUTES.docsApi.replace(/^\//, ''), app, apiDocument, {
    swaggerOptions: { persistAuthorization: true },
  });
  SwaggerModule.setup(ROUTES.docsWebhooks.replace(/^\//, ''), app, webhookDoc, {
    swaggerOptions: { persistAuthorization: true },
  });
  SwaggerModule.setup(ROUTES.docsEvents.replace(/^\//, ''), app, eventsDoc, {
    swaggerOptions: { persistAuthorization: true },
  });

  // Bound slow clients and idle sockets. Without these Node keeps headers and
  // keep-alive connections open far longer than a healthy client needs.
  const httpServer = app.getHttpServer();
  httpServer.requestTimeout = 30_000;
  httpServer.headersTimeout = 15_000;
  httpServer.keepAliveTimeout = 5_000;

  await app.listen(port, '0.0.0.0');

  const logger = new Logger('Bootstrap');
  logger.log(`DukaanHub API listening on http://localhost:${port}${ROUTES.apiBase}`);
  logger.log(`Docs index at http://localhost:${port}${ROUTES.docs}`);
  logger.log(`API Swagger docs at http://localhost:${port}${ROUTES.docsApi}`);
  logger.log(`Webhook Swagger docs at http://localhost:${port}${ROUTES.docsWebhooks}`);
  logger.log(`Events Swagger docs at http://localhost:${port}${ROUTES.docsEvents}`);
  logger.log(`Realtime Socket.IO at http://localhost:${port}${ROUTES.realtimeSocketPath}`);
  logger.log(`Metrics at http://localhost:${port}${ROUTES.metrics}`);
  logger.log(`Health at http://localhost:${port}${ROUTES.health}`);
  logger.log(`Monitoring dashboard at http://localhost:${port}${ROUTES.monitor}`);
}

void bootstrap().catch((error: unknown) => {
  // A bootstrap crash takes down every API, so report it with full context
  // before exiting (Vercel otherwise only shows FUNCTION_INVOCATION_FAILED).
  captureException(error, { phase: 'bootstrap' });
  console.error('[bootstrap] fatal error', error);
  void shutdownTelemetry().finally(() => process.exit(1));
});
