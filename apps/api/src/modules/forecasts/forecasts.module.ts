import { Module } from '@nestjs/common';
import { ProductParametersModule } from '../product-parameters/product-parameters.module.js';
import { SystemModule } from '../system/system.module.js';
import { ForecastRunsController } from './forecast-runs.controller.js';
import { ForecastScheduler } from './forecast.scheduler.js';
import { ForecastsController } from './forecasts.controller.js';
import { ForecastsService } from './forecasts.service.js';
import { MlClientService } from './ml-client.service.js';
import { SalesHistoryController } from './sales-history.controller.js';

@Module({
  imports: [SystemModule, ProductParametersModule],
  controllers: [ForecastRunsController, ForecastsController, SalesHistoryController],
  providers: [MlClientService, ForecastsService, ForecastScheduler],
  exports: [ForecastsService, ForecastScheduler],
})
export class ForecastsModule {}
