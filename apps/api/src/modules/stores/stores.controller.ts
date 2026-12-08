import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StoresService } from './stores.service.js';

@ApiTags('stores')
@ApiBearerAuth()
@Controller('stores')
export class StoresController {
  constructor(@Inject(StoresService) private readonly storesService: StoresService) {}

  @Get()
  findAll() {
    return this.storesService.findAll();
  }
}
