import { Inject, Injectable, Optional } from '@nestjs/common';
import { CACHE_MANAGER, Cache } from '@nestjs/cache-manager';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Asset } from '../assets/entities/asset.entity';

export const REPORTS_SUMMARY_CACHE_KEY = 'reports:summary';
export const REPORTS_SUMMARY_TTL_MS = 30_000;

export interface ReportsSummary {
  total: number;
  byStatus: Record<string, number>;
  byCategory: { name: string; count: number }[];
  byDepartment: { name: string; count: number }[];
  recent: {
    id: string;
    assetId: string;
    name: string;
    status: string;
    createdAt: string;
    category?: { name: string } | null;
    department?: { name: string } | null;
  }[];
}

/**
 * Aggregated platform statistics powering the dashboard and reports pages.
 */
@Injectable()
export class ReportsService {
  constructor(
    @Optional()
    @InjectRepository(Asset)
    private readonly assetRepo?: Repository<Asset>,
    @Optional()
    @Inject(CACHE_MANAGER)
    private readonly cacheManager?: Cache,
  ) {}

  async getSummary(): Promise<ReportsSummary> {
    const cached = await this.cacheManager?.get<ReportsSummary>(
      REPORTS_SUMMARY_CACHE_KEY,
    );
    if (cached) return cached;

    if (!this.assetRepo) {
      return {
        total: 0,
        byStatus: {},
        byCategory: [],
        byDepartment: [],
        recent: [],
      };
    }

    const total = await this.assetRepo.count();

    const statusRows = await this.assetRepo
      .createQueryBuilder('asset')
      .select('asset.status', 'status')
      .addSelect('COUNT(*)::int', 'count')
      .groupBy('asset.status')
      .getRawMany<{ status: string; count: number }>();

    const byStatus: Record<string, number> = {};
    for (const row of statusRows) {
      byStatus[row.status] = Number(row.count);
    }

    const categoryRows = await this.assetRepo
      .createQueryBuilder('asset')
      .leftJoin('asset.category', 'category')
      .select("COALESCE(category.name, 'Uncategorized')", 'name')
      .addSelect('COUNT(*)::int', 'count')
      .groupBy('category.name')
      .orderBy('count', 'DESC')
      .getRawMany<{ name: string; count: number }>();

    const departmentRows = await this.assetRepo
      .createQueryBuilder('asset')
      .leftJoin('asset.department', 'department')
      .select("COALESCE(department.name, 'Unassigned')", 'name')
      .addSelect('COUNT(*)::int', 'count')
      .groupBy('department.name')
      .orderBy('count', 'DESC')
      .getRawMany<{ name: string; count: number }>();

    const recentAssets = await this.assetRepo.find({
      relations: ['category', 'department'],
      order: { createdAt: 'DESC' },
      take: 10,
    });

    const summary: ReportsSummary = {
      total,
      byStatus,
      byCategory: categoryRows.map((r) => ({
        name: r.name,
        count: Number(r.count),
      })),
      byDepartment: departmentRows.map((r) => ({
        name: r.name,
        count: Number(r.count),
      })),
      recent: recentAssets.map((a) => ({
        id: a.id,
        assetId: a.assetTag,
        name: a.name,
        status: a.status,
        createdAt: a.createdAt.toISOString(),
        category: a.category ? { name: a.category.name } : null,
        department: a.department ? { name: a.department.name } : null,
      })),
    };

    await this.cacheManager?.set(
      REPORTS_SUMMARY_CACHE_KEY,
      summary,
      REPORTS_SUMMARY_TTL_MS,
    );
    return summary;
  }

  async invalidateSummaryCache(): Promise<void> {
    await this.cacheManager?.del(REPORTS_SUMMARY_CACHE_KEY);
  }

  async getSummaryExportRows(): Promise<
    Array<{ section: string; key: string; value: number }>
  > {
    const summary = await this.getSummary();
    const rows: Array<{ section: string; key: string; value: number }> = [
      { section: 'Summary', key: 'Total Assets', value: summary.total },
    ];
    for (const [status, count] of Object.entries(summary.byStatus)) {
      rows.push({ section: 'By Status', key: status, value: count });
    }
    for (const item of summary.byCategory) {
      rows.push({ section: 'By Category', key: item.name, value: item.count });
    }
    for (const item of summary.byDepartment) {
      rows.push({ section: 'By Department', key: item.name, value: item.count });
    }
    return rows;
  }
}
