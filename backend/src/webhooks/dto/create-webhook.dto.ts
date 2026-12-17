import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';

/** Every domain event that can currently be subscribed to. */
export const WEBHOOK_EVENTS = [
  'asset.created',
  'asset.status_changed',
  'asset.transferred',
  'transfer.requested',
  'transfer.approved',
  'transfer.rejected',
  'reservation.confirmed',
  'reservation.cancelled',
  'maintenance.due',
  'license.seat_assigned',
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export class CreateWebhookDto {
  @ApiProperty({ example: 'https://ops.example.com/hooks/assetsup' })
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  url!: string;

  @ApiProperty({ enum: WEBHOOK_EVENTS, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(WEBHOOK_EVENTS as unknown as string[], { each: true })
  events!: string[];
}
