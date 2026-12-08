import { IsString, Matches } from 'class-validator';

export class UpdateBusinessDateDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'business_date must be in YYYY-MM-DD format',
  })
  business_date!: string;
}
