import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { BulkApproveRecommendationsDto } from './dto/bulk-approve-recommendations.dto.js';
import { EditRecommendationDto } from './dto/edit-recommendation.dto.js';
import { QueryRecommendationsDto } from './dto/query-recommendations.dto.js';
import { RejectRecommendationDto } from './dto/reject-recommendation.dto.js';
import { RecommendationsService } from './recommendations.service.js';

@ApiTags('recommendations')
@ApiBearerAuth()
@Controller('recommendations')
export class RecommendationsController {
  constructor(
    @Inject(RecommendationsService)
    private readonly recommendationsService: RecommendationsService,
  ) {}

  @Get()
  findAll(@Query() query: QueryRecommendationsDto) {
    return this.recommendationsService.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.recommendationsService.findOne(id);
  }

  @Post('bulk-approve')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.admin, UserRole.inventory_manager)
  bulkApprove(
    @Body() dto: BulkApproveRecommendationsDto,
    @Req() req: { user: { id: number } },
  ) {
    return this.recommendationsService.bulkApprove(dto.ids, req.user.id);
  }

  @Patch(':id/approve')
  @Roles(UserRole.admin, UserRole.inventory_manager)
  approve(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user: { id: number } },
  ) {
    return this.recommendationsService.approve(id, req.user.id);
  }

  @Patch(':id/reject')
  @Roles(UserRole.admin, UserRole.inventory_manager)
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RejectRecommendationDto,
    @Req() req: { user: { id: number } },
  ) {
    return this.recommendationsService.reject(id, dto, req.user.id);
  }

  @Patch(':id/edit')
  @Roles(UserRole.admin, UserRole.inventory_manager)
  edit(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EditRecommendationDto,
    @Req() req: { user: { id: number } },
  ) {
    return this.recommendationsService.edit(id, dto, req.user.id);
  }
}
