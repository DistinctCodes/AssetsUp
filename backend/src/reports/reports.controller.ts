import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { Readable } from 'stream';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ExportQueryDto, ExportFormat } from '../common/dto/export-query.dto';
import { ExportService } from '../common/services/export.service';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
    private readonly exportService: ExportService,
  ) {}

  @Get('summary')
  @ApiOperation({ summary: 'Get aggregated asset summary' })
  getSummary() {
    return this.reportsService.getSummary();
  }

  @Get('summary/export')
  @ApiOperation({ summary: 'Export summary report as CSV or XLSX' })
  async exportSummary(
    @Query() query: ExportQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const rows = await this.reportsService.getSummaryExportRows();
    const columns = [
      { header: 'Section', key: 'section', width: 20 },
      { header: 'Metric', key: 'key', width: 30 },
      { header: 'Count', key: 'value', width: 15 },
    ];
    const stream = Readable.from(rows);
    if (query.format === ExportFormat.XLSX) {
      await this.exportService.streamXlsx(res, columns, stream, 'reports-summary');
      return;
    }
    await this.exportService.streamCsv(res, columns, stream, 'reports-summary');
  }
}
