import { ArrayMaxSize, IsArray, IsEnum, IsString } from 'class-validator';
import { AssetStatusInput } from '../asset-lifecycle.service';

export class BulkStatusDto {
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(200, { message: 'Maximum 200 IDs per request' })
  ids: string[];

  /** Canonical statuses plus the ACTIVE and MAINTENANCE aliases. */
  @IsEnum(AssetStatusInput)
  status: AssetStatusInput;
}
