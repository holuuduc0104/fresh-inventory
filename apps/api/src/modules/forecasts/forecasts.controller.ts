import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { QueryForecastsDto } from './dto/query-forecasts.dto.js';
import { ForecastsService } from './forecasts.service.js';

@ApiTags('forecasts')
@ApiBearerAuth()
@Controller('forecasts')
export class ForecastsController {
  constructor(
    @Inject(ForecastsService) private readonly forecastsService: ForecastsService,
  ) {}

  @Get()
  listForecasts(@Query() query: QueryForecastsDto) {
    return this.forecastsService.listForecasts(query);
  }
}
