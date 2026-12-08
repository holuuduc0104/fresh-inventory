import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { QueryBatchesDto } from './dto/query-batches.dto.js';
import { QueryStockDto } from './dto/query-stock.dto.js';
import { InventoryService } from './inventory.service.js';

@ApiTags('inventory')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(
    @Inject(InventoryService) private readonly inventoryService: InventoryService,
  ) {}

  @Get('batches')
  @ApiOperation({ summary: 'List inventory batches ordered by expiry date ascending' })
  @ApiResponse({ status: 200, description: 'Paginated inventory batches' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  listBatches(@Query() query: QueryBatchesDto) {
    return this.inventoryService.listBatches(query);
  }

  @Get('stock')
  @ApiOperation({ summary: 'Get aggregated stock per (store, product) excluding expired batches from usable stock' })
  @ApiResponse({ status: 200, description: 'Paginated stock summary' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  getStock(@Query() query: QueryStockDto) {
    return this.inventoryService.getStock(query);
  }
}
