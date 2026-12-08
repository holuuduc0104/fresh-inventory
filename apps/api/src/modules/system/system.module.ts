import { Module } from '@nestjs/common';
import { BusinessDateService } from './business-date.service.js';
import { SystemController } from './system.controller.js';

@Module({
  controllers: [SystemController],
  providers: [BusinessDateService],
  exports: [BusinessDateService],
})
export class SystemModule {}
