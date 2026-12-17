import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ImportService, templateHeaders } from './import.service';
import { parseCsvRows } from './csv-row-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;

interface ImportBody {
  dryRun?: boolean | string;
}

/**
 * Bulk asset import HTTP surface (#1901). Both routes are literal paths under
 * `/assets` and this controller registers before the `:id` routes of the asset
 * controller, so `import-template` is never captured as an asset id.
 */
@ApiTags('assets')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER')
@Controller('assets')
export class ImportController {
  constructor(private readonly importService: ImportService) {}

  @Get('import-template')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header(
    'Content-Disposition',
    'attachment; filename="assets-import-template.csv"',
  )
  @ApiOperation({
    summary: 'Download the CSV column template used by POST /assets/import',
  })
  @ApiResponse({ status: 200, description: 'Template CSV text' })
  template(): string {
    const headers = templateHeaders();
    const example = headers
      .map((header) =>
        header === 'assetTag'
          ? 'AST-00001'
          : header === 'name'
            ? 'Example laptop'
            : '',
      )
      .join(',');
    return `${headers.join(',')}\n${example}\n`;
  }

  @Post('import')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMPORT_FILE_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Import assets from a CSV/XLSX upload; dryRun=true validates only and writes nothing',
  })
  @ApiResponse({ status: 201, description: 'Import result summary' })
  @ApiResponse({ status: 400, description: 'Missing or unreadable file' })
  async import(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: ImportBody,
    @Query('dryRun') queryDryRun?: string,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('Upload the import file as "file"');
    }
    const csv = await this.importService.fileToCsv(
      file.mimetype,
      file.originalname,
      file.buffer,
    );
    if (parseCsvRows(csv).length < 2) {
      throw new BadRequestException('The uploaded file contains no data rows');
    }
    const dryRun =
      body.dryRun === true ||
      body.dryRun === 'true' ||
      queryDryRun === 'true' ||
      queryDryRun === '1';
    return this.importService.importAssets(csv, dryRun);
  }
}
