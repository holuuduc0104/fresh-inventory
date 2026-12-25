import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto.js';
import { QueryPurchaseOrdersDto } from './dto/query-purchase-orders.dto.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

@ApiTags('purchase-orders')
@ApiBearerAuth()
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(
    @Inject(PurchaseOrdersService)
    private readonly purchaseOrdersService: PurchaseOrdersService,
  ) {}

  @Get('ready')
  @ApiOperation({
    summary:
      'List approved recommendations from latest run not yet attached to a PO, grouped by (store_id, expected_delivery_date)',
  })
  getReady() {
    return this.purchaseOrdersService.getReady();
  }

  @Post()
  @Roles(UserRole.purchasing_staff, UserRole.admin)
  @ApiOperation({
    summary:
      'Create a purchase order from approved recommendations sharing one store and one expected delivery date (P & A only)',
  })
  @ApiResponse({ status: 201, description: 'Purchase order created' })
  @ApiResponse({
    status: 400,
    description: 'Cross-store recommendation, mixed expected delivery dates, or zero-quantity line',
  })
  @ApiResponse({ status: 403, description: 'Forbidden (inventory_manager cannot create POs)' })
  @ApiResponse({ status: 409, description: 'Already ordered, not approved, or run superseded' })
  create(@Body() dto: CreatePurchaseOrderDto, @Req() req: { user: { id: number } }) {
    return this.purchaseOrdersService.create(dto, req.user.id);
  }

  @Get()
  @ApiOperation({ summary: 'List purchase orders (paginated, filterable)' })
  findAll(@Query() query: QueryPurchaseOrdersDto) {
    return this.purchaseOrdersService.findAll(query);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({
    summary:
      'Export purchase orders as UTF-8 BOM CSV (Purchasing Staff exports own orders only)',
  })
  async exportCsv(
    @Query() query: QueryPurchaseOrdersDto,
    @Req() req: { user: { id: number; role: UserRole } },
    @Res() res: Response,
  ) {
    const { filename, csv } = await this.purchaseOrdersService.exportCsv(query, req.user);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get purchase order details with line items' })
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.purchaseOrdersService.findOne(id);
  }

  @Patch(':id/cancel')
  @Roles(UserRole.purchasing_staff, UserRole.admin)
  @ApiOperation({ summary: 'Cancel an unreceived purchase order (P & A only)' })
  @ApiResponse({ status: 200, description: 'Purchase order cancelled' })
  @ApiResponse({ status: 403, description: 'Forbidden (inventory_manager cannot cancel POs)' })
  @ApiResponse({ status: 409, description: 'Already cancelled or goods already received' })
  cancel(@Param('id', ParseIntPipe) id: number) {
    return this.purchaseOrdersService.cancel(id);
  }
}
