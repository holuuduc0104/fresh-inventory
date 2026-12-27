import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CreateProductParameterDto } from './dto/create-product-parameter.dto.js';
import { EffectiveParametersQueryDto } from './dto/effective-parameters-query.dto.js';
import { QueryProductParametersDto } from './dto/query-product-parameters.dto.js';
import { UpdateProductParameterDto } from './dto/update-product-parameter.dto.js';
import { ProductParametersService } from './product-parameters.service.js';

@ApiTags('product-parameters')
@ApiBearerAuth()
@Controller('product-parameters')
export class ProductParametersController {
  constructor(
    @Inject(ProductParametersService)
    private readonly productParametersService: ProductParametersService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List product parameters with pagination and filters' })
  @ApiResponse({ status: 200, description: 'Paginated list of product parameters' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  findAll(@Query() query: QueryProductParametersDto) {
    return this.productParametersService.findAll(query);
  }

  @Get('effective')
  @ApiOperation({ summary: 'Get effective product parameters for a product and store' })
  @ApiResponse({ status: 200, description: 'Effective parameters with source (store or default)' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Product, store, or parameters not found' })
  getEffective(@Query() query: EffectiveParametersQueryDto) {
    return this.productParametersService.getEffectiveParameters(
      query.product_id,
      query.store_id,
    );
  }

  @Roles(UserRole.admin)
  @Post()
  @ApiOperation({ summary: 'Create product parameters (admin only)' })
  @ApiResponse({ status: 201, description: 'Product parameters created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Product or store not found' })
  @ApiResponse({ status: 409, description: 'Duplicate (product_id, store_id) pair' })
  create(@Body() dto: CreateProductParameterDto) {
    return this.productParametersService.create(dto);
  }

  @Roles(UserRole.admin)
  @Patch(':id')
  @ApiOperation({ summary: 'Update product parameters (admin only)' })
  @ApiResponse({ status: 200, description: 'Product parameters updated' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'ProductParameter not found' })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateProductParameterDto) {
    return this.productParametersService.update(id, dto);
  }

  @Roles(UserRole.admin)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a store-specific parameter override (admin only)' })
  @ApiResponse({ status: 200, description: 'Store override deleted' })
  @ApiResponse({ status: 400, description: 'Cannot delete default parameters' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'ProductParameter not found' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.productParametersService.removeOverride(id);
  }
}
