import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/**
 * Fields `PATCH /assets/:id` may change. The global whitelisting pipe drops
 * everything else: status, tags, department and assignee each have their own
 * route.
 */
export class UpdateAssetDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(255) name?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsString() locationId?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() condition?: string;
  @IsOptional() @IsString() serialNumber?: string;
  @IsOptional() @IsString() model?: string;
  @IsOptional() @IsString() manufacturer?: string;
  @IsOptional() @IsDateString() purchaseDate?: Date;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) purchaseCost?: number;
  /** The frontend's name for `purchaseCost`. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) purchasePrice?: number;
  @IsOptional() @IsString() @MaxLength(8) currency?: string;
  @IsOptional() @IsDateString() warrantyExpiry?: Date;
  @IsOptional() @IsDateString() insuranceExpiry?: Date;
  @IsOptional() @IsString() supplierId?: string;
  @IsOptional() @IsString() imageUrl?: string;
  @IsOptional() @IsBoolean() isDigital?: boolean;
  @IsOptional() @IsString() depreciationMethod?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) usefulLifeMonths?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) salvageValue?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) currentValue?: number;
}
