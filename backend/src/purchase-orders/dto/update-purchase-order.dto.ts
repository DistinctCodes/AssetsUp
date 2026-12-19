import {
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class UpdatePurchaseOrderLineDto {
  @IsOptional() @IsString() productId?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() quantity?: number;
  @IsOptional() unitPrice?: number;
}

export class UpdatePurchaseOrderDto {
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsDateString() expectedDeliveryDate?: Date;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => UpdatePurchaseOrderLineDto) lines?: UpdatePurchaseOrderLineDto[];
}
