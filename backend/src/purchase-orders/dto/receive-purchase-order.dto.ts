import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsInt, IsOptional, IsUUID, Min, ValidateNested } from 'class-validator';

export class ReceivePurchaseOrderLineDto {
  @ApiProperty({ description: 'Line item UUID' })
  @IsUUID()
  lineItemId: string;

  @ApiProperty({ description: 'Quantity received in this delivery', minimum: 0 })
  @IsInt()
  @Min(0)
  receivedQuantity: number;
}

export class ReceivePurchaseOrderDto {
  @ApiPropertyOptional({ type: [ReceivePurchaseOrderLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReceivePurchaseOrderLineDto)
  items?: ReceivePurchaseOrderLineDto[];
}
