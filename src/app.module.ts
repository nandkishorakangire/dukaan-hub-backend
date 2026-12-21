import { MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AdsModule } from './ads/ads.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AutomatedTestingModule } from './automated-testing/automated-testing.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { OutboxModule } from './outbox/outbox.module';
import { MonitorToolsModule } from './monitor-tools/monitor-tools.module';
import { MonitorAuthModule } from './monitor-auth/monitor-auth.module';
import { AdminPersonalModule } from './admin-personal/admin-personal.module';
import { JobsModule } from './jobs/jobs.module';
import { DbGatewayModule } from './db-gateway/db-gateway.module';
import { RequestStatsMiddleware } from './monitoring/request-stats.middleware';
import { ActivityAuditMiddleware } from './audit/activity-audit.middleware';
import { IpBlocklistMiddleware } from './monitoring/ip-blocklist.middleware';
import { CustomPolicyGuard } from './monitoring/custom-policy.guard';
import { AddressesModule } from './addresses/addresses.module';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { MarketplacesModule } from './marketplaces/marketplaces.module';
import { CategoriesModule } from './categories/categories.module';
import { SectionSlotsModule } from './section-slots/section-slots.module';
import { ServiceBookingsModule } from './service-bookings/service-bookings.module';
import { FeaturePermissionsModule } from './feature-permissions/feature-permissions.module';
import { ClientPolicyModule } from './client-policy/client-policy.module';
import { AppReleasesModule } from './app-releases/app-releases.module';
import { BrandingAssetsModule } from './branding-assets/branding-assets.module';
import { ChatModule } from './chat/chat.module';
import { CouponsModule } from './coupons/coupons.module';
import { SettingsModule } from './settings/settings.module';
import { AuditModule } from './audit/audit.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { CdnModule } from './cdn/cdn.module';
import { RefundsModule } from './refunds/refunds.module';
import { DisputesModule } from './disputes/disputes.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AdminScopeGuard } from './common/guards/admin-scope.guard';
import { AppThrottlerGuard } from './common/guards/throttler.guard';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { DecimalSerializerInterceptor } from './common/interceptors/decimal-serializer.interceptor';
import { TelemetryModule } from './common/telemetry/telemetry.module';
import configuration from './config/configuration';
import { envValidationSchema } from './config/env.validation';
import { HealthController } from './health/health.controller';
import { InternalController } from './internal/internal.controller';
import { PublicLegalController } from './legal/public-legal.controller';
import { NotificationsModule } from './notifications/notifications.module';
import { OrdersModule } from './orders/orders.module';
import { PagesModule } from './pages/pages.module';
import { PaymentMethodsModule } from './payment-methods/payment-methods.module';
import { PaymentsModule } from './payments/payments.module';
import { DatabaseModule } from './db/database.module';
import { ProductsModule } from './products/products.module';
import { RealtimeModule } from './realtime/realtime.module';
import { StorageModule } from './storage/storage.module';
import { UploadsModule } from './uploads/uploads.module';
import { TestStreamsModule } from './test-streams/test-streams.module';
import { UsersModule } from './users/users.module';
import { VideoAnalyticsModule } from './video-analytics/video-analytics.module';

function detectNodeEnvFromCommand(): string | undefined {
  const event = process.env.npm_lifecycle_event;
  if (event === 'start:prod' || event === 'build' || event === 'build:api') return 'production';
  if (event === 'start:dev' || event === 'start:debug' || event === 'start' || event === 'test') {
    return event === 'test' ? 'test' : 'development';
  }

  const argv = process.argv.join(' ');
  if (argv.includes('dist/main')) return 'production';
  if (argv.includes('--watch') || argv.includes('start:dev')) return 'development';
  return undefined;
}

function resolveNodeEnv(): string | undefined {
  if (process.env.NODE_ENV) return process.env.NODE_ENV;

  for (const file of ['.env.development.local', '.env.development', '.env.local', '.env']) {
    if (!fs.existsSync(file)) continue;
    const parsed = dotenv.parse(fs.readFileSync(file));
    if (parsed.NODE_ENV) {
      process.env.NODE_ENV = parsed.NODE_ENV;
      return parsed.NODE_ENV;
    }
  }

  const detected = detectNodeEnvFromCommand();
  if (detected) {
    process.env.NODE_ENV = detected;
    return detected;
  }

  return undefined;
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: (() => {
        const nodeEnv = resolveNodeEnv();
        if (nodeEnv === 'production') {
          return ['.env.production.local', '.env.production', '.env.local', '.env'];
        }
        if (nodeEnv === 'development') {
          return ['.env.development.local', '.env.development', '.env.local', '.env'];
        }
        if (nodeEnv) {
          return [`.env.${nodeEnv}.local`, `.env.${nodeEnv}`, '.env.local', '.env'];
        }
        return ['.env.development.local', '.env.development', '.env.local', '.env'];
      })(),
      load: [configuration],
      validate: (config: Record<string, unknown>) => {
        const { error, value } = envValidationSchema.validate(config, {
          abortEarly: false,
          allowUnknown: true,
        });
        if (error) {
          throw new Error(`Environment validation failed: ${error.message}`);
        }
        // Fallback when an env file defines a key but leaves it empty (Nest precedence can pick that empty value).
        const v = value as Record<string, any>;
        const dbUrl = String(v.DATABASE_URL || '').trim();
        const directUrl = String(v.DIRECT_DATABASE_URL || '').trim();
        v.DATABASE_URL = dbUrl || directUrl;
        v.DIRECT_DATABASE_URL = directUrl || dbUrl;
        if (!v.DATABASE_URL) {
          throw new Error(
            'Environment validation failed: "DATABASE_URL" is required (or set DIRECT_DATABASE_URL)',
          );
        }
        return v;
      },
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          name: 'default',
          ttl: (config.get<number>('throttle.ttl') ?? 60) * 1000,
          limit: config.get<number>('throttle.limit') ?? 120,
        },
        {
          name: 'analytics',
          ttl: 60_000,
          limit: 300,
        },
      ],
    }),
    DatabaseModule,
    TelemetryModule,
    MonitoringModule,
    OutboxModule,
    AutomatedTestingModule,
    MonitorAuthModule,
    JobsModule,
    DbGatewayModule,
    AdminPersonalModule,
    MonitorToolsModule,
    NotificationsModule,
    AuthModule,
    UsersModule,
    AddressesModule,
    MarketplacesModule,
    CategoriesModule,
    SectionSlotsModule,
    ServiceBookingsModule,
    FeaturePermissionsModule,
    ClientPolicyModule,
    AppReleasesModule,
    BrandingAssetsModule,
    ProductsModule,
    OrdersModule,
    CampaignsModule,
    CdnModule,
    PaymentsModule,
    PaymentMethodsModule,
    ChatModule,
    RealtimeModule,
    PagesModule,
    AdsModule,
    VideoAnalyticsModule,
    AnalyticsModule,
    TestStreamsModule,
    StorageModule,
    UploadsModule,
    CouponsModule,
    SettingsModule,
    AuditModule,
    RefundsModule,
    DisputesModule,
  ],
  controllers: [AppController, HealthController, InternalController, PublicLegalController],
  providers: [
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: AdminScopeGuard },
    { provide: APP_GUARD, useClass: CustomPolicyGuard },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: DecimalSerializerInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(RequestStatsMiddleware, ActivityAuditMiddleware, IpBlocklistMiddleware)
      .forRoutes('{*path}');
  }
}
