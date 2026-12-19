import { Type } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateCategoryDto {
  @IsString() @MinLength(1) @MaxLength(255) name: string;
  @IsString() @MinLength(1) @MaxLength(50) code: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() parentCategoryId?: string;
  @IsOptional() @IsString() icon?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) defaultDepreciationRate?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) defaultUsefulLifeMonths?: number;
}
