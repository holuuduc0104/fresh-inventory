import { Body, Controller, Get, Inject, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { BusinessDateService } from './business-date.service.js';
import { UpdateBusinessDateDto } from './dto/update-business-date.dto.js';

@ApiTags('system')
@ApiBearerAuth()
@Controller('system')
export class SystemController {
  constructor(
    @Inject(BusinessDateService)
    private readonly businessDateService: BusinessDateService,
  ) {}

  @Get('business-date')
  getBusinessDate() {
    return this.businessDateService.getBusinessDateInfo();
  }

  @Patch('business-date')
  @Roles(UserRole.admin)
  updateBusinessDate(@Body() dto: UpdateBusinessDateDto) {
    return this.businessDateService.setBusinessDate(dto.business_date);
  }
}
