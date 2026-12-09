import { Module } from '@nestjs/common';
import { ProductParametersModule } from '../product-parameters/product-parameters.module.js';
import { BusinessDateService } from './business-date.service.js';
import { CloseDayService } from './close-day.service.js';
import { SystemController } from './system.controller.js';

@Module({
  imports: [ProductParametersModule],
  controllers: [SystemController],
  providers: [BusinessDateService, CloseDayService],
  exports: [BusinessDateService],
})
export class SystemModule {}
