import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateDepartmentDto {
  @IsString() @MinLength(1) @MaxLength(255) name: string;
  @IsString() @MinLength(1) @MaxLength(50) code: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() managerId?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() parentDepartmentId?: string;
}
