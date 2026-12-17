import { IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

export class CreateAssetDocumentDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  /** Alias for `title`, as sent by the frontend. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  /** External link, used when no file is uploaded. HTTPS only. */
  @IsOptional()
  @IsUrl(
    {
      protocols: ['https'],
      require_protocol: true,
      require_tld: true,
      allow_underscores: false,
    },
    { message: 'fileUrl must be an https URL' },
  )
  @MaxLength(2048)
  fileUrl?: string;
}
