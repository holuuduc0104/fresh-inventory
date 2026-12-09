import { ApiPropertyOptional } from '@nestjs/swagger';
import { RecommendationStatus, RiskFlag } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

export const RECOMMENDATION_SORT_FIELDS = [
  'store',
  'product',
  'in_stock',
  'suggested_order',
  'risk_flag',
  'status',
] as const;

export type RecommendationSortField = (typeof RECOMMENDATION_SORT_FIELDS)[number];

export class QueryRecommendationsDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  run_id?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  store_id?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  product_id?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  family?: string;

  @ApiPropertyOptional({ enum: RecommendationStatus })
  @IsOptional()
  @IsEnum(RecommendationStatus)
  status?: RecommendationStatus;

  @ApiPropertyOptional({ enum: RiskFlag })
  @IsOptional()
  @IsEnum(RiskFlag)
  risk_flag?: RiskFlag;

  @ApiPropertyOptional({ description: 'Search by product SKU or name' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({ enum: RECOMMENDATION_SORT_FIELDS })
  @IsOptional()
  @IsIn(RECOMMENDATION_SORT_FIELDS)
  sort_by?: RecommendationSortField;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sort_dir?: 'asc' | 'desc';
}
