import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { QuerySalesHistoryDto } from './dto/query-sales-history.dto.js';
import { ForecastsService } from './forecasts.service.js';

@ApiTags('sales-history')
@ApiBearerAuth()
@Controller('sales-history')
export class SalesHistoryController {
  constructor(
    @Inject(ForecastsService) private readonly forecastsService: ForecastsService,
  ) {}

  @Get()
  listSalesHistory(@Query() query: QuerySalesHistoryDto) {
    return this.forecastsService.listSalesHistory(query);
  }
}
