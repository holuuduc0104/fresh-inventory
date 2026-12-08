import { Module } from '@nestjs/common';
import { ProductParametersController } from './product-parameters.controller.js';
import { ProductParametersService } from './product-parameters.service.js';

@Module({
  controllers: [ProductParametersController],
  providers: [ProductParametersService],
  exports: [ProductParametersService],
})
export class ProductParametersModule {}
