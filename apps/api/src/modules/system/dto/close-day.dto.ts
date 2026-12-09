import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

export class CloseDayDto {
  @ApiPropertyOptional({
    default: false,
    description: 'Automatically receive due purchase orders (expected_delivery_date <= D) at start of day D',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  auto_receive_due?: boolean;
}
