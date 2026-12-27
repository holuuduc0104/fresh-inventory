import { Controller, Get, Header, Inject, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { QueryReportsDto } from './dto/query-reports.dto.js';
import { ReportsService } from './reports.service.js';

@ApiTags('reports')
@ApiBearerAuth()
@Roles(UserRole.admin, UserRole.inventory_manager)
@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reportsService: ReportsService,
  ) {}

  @Get('daily-performance')
  @ApiOperation({ summary: 'Daily performance report from daily_closings (A & M)' })
  @ApiResponse({ status: 200, description: 'Daily performance metrics and totals' })
  @ApiResponse({ status: 403, description: 'Forbidden (purchasing_staff)' })
  getDailyPerformance(@Query() query: QueryReportsDto) {
    return this.reportsService.getDailyPerformance(query);
  }

  @Get('daily-performance/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'Export daily performance report as UTF-8 BOM CSV (A & M)' })
  async exportDailyPerformance(
    @Query() query: QueryReportsDto,
    @Res() res: Response,
  ) {
    const { filename, csv } = await this.reportsService.exportDailyPerformanceCsv(query);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get('forecast-accuracy')
  @ApiOperation({ summary: 'Forecast accuracy on closed days (A & M)' })
  @ApiResponse({ status: 200, description: 'WAPE and P10-P90 coverage by family and horizon' })
  @ApiResponse({ status: 403, description: 'Forbidden (purchasing_staff)' })
  getForecastAccuracy(@Query() query: QueryReportsDto) {
    return this.reportsService.getForecastAccuracy(query);
  }

  @Get('forecast-accuracy/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'Export forecast accuracy report as UTF-8 BOM CSV (A & M)' })
  async exportForecastAccuracy(
    @Query() query: QueryReportsDto,
    @Res() res: Response,
  ) {
    const { filename, csv } = await this.reportsService.exportForecastAccuracyCsv(query);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get('recommendation-decisions')
  @ApiOperation({ summary: 'Recommendation decisions breakdown by status, user, and family (A & M)' })
  @ApiResponse({ status: 200, description: 'Decision rates and quantity deltas' })
  @ApiResponse({ status: 403, description: 'Forbidden (purchasing_staff)' })
  getRecommendationDecisions(@Query() query: QueryReportsDto) {
    return this.reportsService.getRecommendationDecisions(query);
  }

  @Get('recommendation-decisions/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'Export recommendation decisions report as UTF-8 BOM CSV (A & M)' })
  async exportRecommendationDecisions(
    @Query() query: QueryReportsDto,
    @Res() res: Response,
  ) {
    const { filename, csv } =
      await this.reportsService.exportRecommendationDecisionsCsv(query);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }
}
