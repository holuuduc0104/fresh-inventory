import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { BusinessDateService } from './business-date.service.js';
import { CloseDayService } from './close-day.service.js';
import { CloseDayDto } from './dto/close-day.dto.js';
import { UpdateBusinessDateDto } from './dto/update-business-date.dto.js';

@ApiTags('system')
@ApiBearerAuth()
@Controller('system')
export class SystemController {
  constructor(
    @Inject(BusinessDateService)
    private readonly businessDateService: BusinessDateService,
    @Inject(CloseDayService)
    private readonly closeDayService: CloseDayService,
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

  @Post('close-day')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.admin, UserRole.inventory_manager)
  @ApiOperation({
    summary: 'Advance business date by 1 day: optionally auto-receive due POs, fulfill FIFO sales, expire stock, and record daily_closings (A & M)',
  })
  @ApiResponse({ status: 200, description: 'Day closed and business_date incremented' })
  @ApiResponse({ status: 403, description: 'Forbidden (purchasing_staff cannot close day)' })
  @ApiResponse({ status: 409, description: 'No more sales data, forecast running, or concurrent close-day' })
  closeDay(
    @Body() dto: CloseDayDto,
    @Req() req: { user: { id: number } },
  ) {
    return this.closeDayService.closeDay({
      autoReceiveDue: dto.auto_receive_due ?? false,
      userId: req.user.id,
    });
  }
}
