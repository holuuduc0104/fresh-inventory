// Must stay the first import: it loads apps/api/.env before anything imports Prisma Client.
import { API_ENV_FILE, ROOT_ENV_FILE } from './config/load-env.js';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { DailyClosingsModule } from './modules/daily-closings/daily-closings.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from './modules/auth/guards/roles.guard.js';
import { ForecastsModule } from './modules/forecasts/forecasts.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { ProductParametersModule } from './modules/product-parameters/product-parameters.module.js';
import { ProductsModule } from './modules/products/products.module.js';
import { PurchaseOrdersModule } from './modules/purchase-orders/purchase-orders.module.js';
import { RecommendationsModule } from './modules/recommendations/recommendations.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { StoresModule } from './modules/stores/stores.module.js';
import { SystemModule } from './modules/system/system.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [API_ENV_FILE, ROOT_ENV_FILE],
    }),
    ScheduleModule.forRoot(),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
    PrismaModule,
    AuthModule,
    UsersModule,
    ProductsModule,
    ProductParametersModule,
    StoresModule,
    SystemModule,
    InventoryModule,
    ForecastsModule,
    RecommendationsModule,
    DashboardModule,
    PurchaseOrdersModule,
    DailyClosingsModule,
    ReportsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}
