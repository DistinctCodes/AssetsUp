import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as ExcelJS from 'exceljs';
import { Asset } from '../assets/entities/asset.entity';
import { Category } from '../categories/entities/category.entity';
import {
  buildImportPlan,
  ImportColumn,
} from './csv-row-validator';

export interface ImportRowError {
  row: number;
  message: string;
}

export interface ImportResult {
  dryRun: boolean;
  total: number;
  valid: number;
  invalid: number;
  created: number;
  errors: ImportRowError[];
}

/**
 * Columns accepted by the import template. `assetTag` matches the entity
 * column; the old template's `assetId` header no longer matches anything and is
 * intentionally absent (#1901).
 */
export const IMPORT_COLUMNS: ImportColumn[] = [
  { name: 'assetTag', required: true, maxLength: 64 },
  { name: 'name', required: true, maxLength: 255 },
  { name: 'category' },
  { name: 'serialNumber' },
  { name: 'manufacturer' },
  { name: 'model' },
  { name: 'status' },
  { name: 'condition' },
  {
    name: 'purchaseDate',
    validate: (value) =>
      value === '' || !Number.isNaN(Date.parse(value))
        ? null
        : 'purchaseDate must be an ISO-8601 date',
  },
  {
    name: 'purchaseCost',
    validate: (value) =>
      value === '' || /^\d+(\.\d{1,2})?$/.test(value)
        ? null
        : 'purchaseCost must be a decimal number',
  },
];

/** Header row for the downloadable import template. */
export function templateHeaders(): string[] {
  return IMPORT_COLUMNS.map((column) => column.name);
}

/**
 * Bulk asset import from CSV/XLSX with dry-run validation (#1901).
 *
 * Rows are validated with the shared `csv-row-validator` plan builder: a bad
 * row is reported (with its row number) instead of aborting the import, and a
 * dry run writes nothing. A non-dry-run inserts every valid row inside one
 * transaction, so a mid-file failure leaves no partial import behind.
 */
@Injectable()
export class ImportService {
  constructor(
    @InjectRepository(Asset)
    private readonly assetRepo: Repository<Asset>,
    @InjectRepository(Category)
    private readonly categoryRepo: Repository<Category>,
    private readonly dataSource: DataSource,
  ) {}

  /** CSV text for an uploaded CSV or XLSX file. */
  async fileToCsv(
    mimetype: string | undefined,
    originalname: string | undefined,
    buffer: Buffer,
  ): Promise<string> {
    const isXlsx =
      (mimetype ?? '').includes('spreadsheet') ||
      /\.(xlsx|xlsm)$/i.test(originalname ?? '');
    if (!isXlsx) return buffer.toString('utf8');

    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
      throw new BadRequestException('Could not read the uploaded XLSX file');
    }
    const sheet = workbook.worksheets[0];
    if (!sheet) return '';
    const lines: string[] = [];
    sheet.eachRow((row) => {
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => {
        const text = cell.text ?? '';
        values.push(
          /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text,
        );
      });
      lines.push(values.join(','));
    });
    return lines.join('\n');
  }

  async importAssets(
    csvText: string | null | undefined,
    dryRun = true,
  ): Promise<ImportResult> {
    const plan = buildImportPlan(csvText, IMPORT_COLUMNS);
    const errors: ImportRowError[] = plan.invalid.flatMap((row) =>
      row.errors.map((error) => ({
        row: row.rowNumber,
        message: `${error.column}: ${error.message}`,
      })),
    );

    let created = 0;
    if (!dryRun && plan.valid.length > 0) {
      const rows = plan.valid.map((row) => row.record);
      const categoryIds = await this.resolveCategoryIds(rows);
      const entities = rows.map((record) => ({
        assetTag: record.assetTag,
        name: record.name,
        categoryId: record.category ? categoryIds.get(record.category) : null,
        serialNumber: record.serialNumber || undefined,
        manufacturer: record.manufacturer || undefined,
        model: record.model || undefined,
        status: record.status || undefined,
        condition: record.condition || undefined,
        purchaseDate: record.purchaseDate
          ? new Date(record.purchaseDate)
          : undefined,
        purchaseCost: record.purchaseCost ? Number(record.purchaseCost) : 0,
      }));
      created = await this.dataSource.transaction(async (manager) =>
        manager.insert(Asset, entities as Partial<Asset>[]),
      ).then((result) => result.identifiers.length);
    }

    return {
      dryRun,
      total: plan.totalRows,
      valid: plan.valid.length,
      invalid: plan.invalid.length,
      created,
      errors,
    };
  }

  /**
   * Map a template's category names to ids. An unknown name resolves to
   * `undefined` and the row is imported without a category: import must not
   * silently strand valid rows behind reference data that may not exist yet.
   */
  private async resolveCategoryIds(
    rows: Record<string, string>[],
  ): Promise<Map<string, string | undefined>> {
    const names = [
      ...new Set(
        rows.map((row) => (row.category ?? '').trim()).filter(Boolean),
      ),
    ];
    const map = new Map<string, string | undefined>();
    if (names.length === 0) return map;
    const categories = await this.categoryRepo.find();
    for (const name of names) {
      const match = categories.find(
        (category) => category.name.toLowerCase() === name.toLowerCase(),
      );
      map.set(name, match?.id);
    }
    return map;
  }

  /** Header row for the downloadable import template. */
  getTemplateHeaders(): string[] {
    return templateHeaders();
  }
}
