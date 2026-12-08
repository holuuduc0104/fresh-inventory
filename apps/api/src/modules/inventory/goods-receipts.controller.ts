import { Body, Controller, Inject, Post, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CreateGoodsReceiptDto } from './dto/create-goods-receipt.dto.js';
import { InventoryService } from './inventory.service.js';

@ApiTags('goods-receipts')
@ApiBearerAuth()
@Controller('goods-receipts')
export class GoodsReceiptsController {
  constructor(
    @Inject(InventoryService) private readonly inventoryService: InventoryService,
  ) {}

  @Roles(UserRole.purchasing_staff, UserRole.admin)
  @Post()
  @ApiOperation({ summary: 'Receive one or more inventory batches in a transaction (P & A only)' })
  @ApiResponse({ status: 201, description: 'Batches created' })
  @ApiResponse({ status: 400, description: 'Invalid quantity or expiry_date <= received_date' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden (inventory_manager cannot receive goods)' })
  @ApiResponse({ status: 404, description: 'Store, product, parameters, or PO item not found' })
  create(
    @Body() dto: CreateGoodsReceiptDto,
    @Req() req: { user: { id: number } },
  ) {
    return this.inventoryService.createGoodsReceipts(dto, req.user.id);
  }
}
