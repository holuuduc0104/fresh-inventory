import { Module } from '@nestjs/common';
import { SystemModule } from '../system/system.module.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

@Module({
  imports: [SystemModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
