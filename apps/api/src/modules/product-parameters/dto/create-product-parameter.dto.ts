import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, IsPositive, Min } from 'class-validator';

export class CreateProductParameterDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  product_id!: number;

  @ApiPropertyOptional({ example: 1, nullable: true, description: 'Null means default for all stores' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  store_id?: number | null = null;

  @ApiProperty({ example: 1, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  lead_time_days!: number;

  @ApiProperty({ example: 3, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  shelf_life_days!: number;

  @ApiProperty({ example: 2.2 })
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  shortage_cost!: number;

  @ApiProperty({ example: 1.5 })
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  waste_cost!: number;

  @ApiProperty({ example: 6, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  order_multiple!: number;
}
