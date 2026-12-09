import { Module } from '@nestjs/common';
import { ProductParametersModule } from '../product-parameters/product-parameters.module.js';
import { SystemModule } from '../system/system.module.js';
import { PurchaseOrdersController } from './purchase-orders.controller.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

@Module({
  imports: [ProductParametersModule, SystemModule],
  controllers: [PurchaseOrdersController],
  providers: [PurchaseOrdersService],
  exports: [PurchaseOrdersService],
})
export class PurchaseOrdersModule {}
