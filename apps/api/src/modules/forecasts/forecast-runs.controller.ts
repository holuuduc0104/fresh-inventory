import {
  Controller,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ForecastTriggerType, UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { QueryForecastRunsDto } from './dto/query-forecast-runs.dto.js';
import { ForecastsService } from './forecasts.service.js';

@ApiTags('forecast-runs')
@ApiBearerAuth()
@Controller('forecast-runs')
export class ForecastRunsController {
  constructor(
    @Inject(ForecastsService) private readonly forecastsService: ForecastsService,
  ) {}

  @Post()
  @Roles(UserRole.admin, UserRole.inventory_manager)
  runForecast(@Req() req: { user: { id: number } }) {
    return this.forecastsService.runForecast({
      triggerType: ForecastTriggerType.manual,
      triggeredBy: req.user.id,
    });
  }

  @Get()
  listRuns(@Query() query: QueryForecastRunsDto) {
    return this.forecastsService.listRuns(query);
  }

  @Get(':id')
  getRunById(@Param('id', ParseIntPipe) id: number) {
    return this.forecastsService.getRunById(id);
  }
}
