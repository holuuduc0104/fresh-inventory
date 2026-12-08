import { Module } from '@nestjs/common';
import { ProductParametersModule } from '../product-parameters/product-parameters.module.js';
import { GoodsReceiptsController } from './goods-receipts.controller.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryService } from './inventory.service.js';

@Module({
  imports: [ProductParametersModule],
  controllers: [GoodsReceiptsController, InventoryController],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
