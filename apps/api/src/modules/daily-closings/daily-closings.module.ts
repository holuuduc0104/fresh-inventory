import { Module } from '@nestjs/common';
import { DailyClosingsController } from './daily-closings.controller.js';
import { DailyClosingsService } from './daily-closings.service.js';

@Module({
  controllers: [DailyClosingsController],
  providers: [DailyClosingsService],
  exports: [DailyClosingsService],
})
export class DailyClosingsModule {}
