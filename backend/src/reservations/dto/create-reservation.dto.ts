import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateReservationDto {
  @ApiProperty({ format: 'uuid', description: 'UUID of the asset to reserve' })
  @IsUUID()
  assetId: string;

  @ApiProperty({ format: 'date-time', description: 'Reservation start timestamp (ISO 8601)' })
  @IsISO8601()
  startsAt: string;

  @ApiProperty({ format: 'date-time', description: 'Reservation end timestamp (ISO 8601)' })
  @IsISO8601()
  endsAt: string;

  @ApiPropertyOptional({ maxLength: 500, description: 'Optional purpose for the reservation' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  purpose?: string;
}
