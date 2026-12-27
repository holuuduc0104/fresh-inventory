import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty({ example: 'New Staff Member' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 'newstaff@freshinventory.local' })
  @IsEmail()
  @MaxLength(191)
  email!: string;

  @ApiProperty({ enum: UserRole, example: UserRole.purchasing_staff })
  @IsEnum(UserRole)
  role!: UserRole;

  @ApiProperty({ example: 'StrongPass123', minLength: 10 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password!: string;

  @ApiPropertyOptional({ example: 1, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  store_id?: number | null = null;
}
