import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DailyClosingsService } from './daily-closings.service.js';
import { QueryDailyClosingsDto } from './dto/query-daily-closings.dto.js';

@ApiTags('daily-closings')
@ApiBearerAuth()
@Controller('daily-closings')
export class DailyClosingsController {
  constructor(
    @Inject(DailyClosingsService)
    private readonly dailyClosingsService: DailyClosingsService,
  ) {}

  @Get('summary')
  @ApiOperation({
    summary:
      'Summarize daily closings by date and family. fill_rate = fulfilled / sales; waste_rate = expired / (opening_stock_at_window_start + total_received_in_window).',
  })
  getSummary(@Query() query: QueryDailyClosingsDto) {
    return this.dailyClosingsService.getSummary(query);
  }

  @Get()
  @ApiOperation({ summary: 'List daily closing rows (paginated, filterable)' })
  findAll(@Query() query: QueryDailyClosingsDto) {
    return this.dailyClosingsService.findAll(query);
  }
}
