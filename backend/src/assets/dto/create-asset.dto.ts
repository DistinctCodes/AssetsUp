import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/**
 * Fields accepted when creating a new asset via POST /assets.
 */
export class CreateAssetDto {
  @IsString() @MinLength(1) @MaxLength(255) name: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsString() locationId?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() assignedToId?: string;
  @IsOptional() @IsString() condition?: string;
  @IsOptional() @IsString() serialNumber?: string;
  @IsOptional() @IsString() model?: string;
  @IsOptional() @IsString() manufacturer?: string;
  @IsOptional() @IsDateString() purchaseDate?: Date;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) purchaseCost?: number;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() isDepreciable?: boolean;
}
