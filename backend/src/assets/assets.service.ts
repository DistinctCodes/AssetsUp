import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CACHE_MANAGER, Cache } from '@nestjs/cache-manager';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  LIKE_ESCAPE,
  containsPattern,
  resolveSort,
} from '../common/utils/list-query';
import {
  formatPublicTag,
  generatePublicTag,
  parsePublicTag,
} from './public-asset-tag';
import { ASSET_SORT_COLUMNS } from './dto/list-assets-query.dto';
import { PublicAssetDto, toPublicAsset } from './dto/public-asset.dto';
import { Asset, ASSET_DETAIL_RELATIONS } from './entities/asset.entity';
import { AssetLifecycleService, AssetStatus } from './asset-lifecycle.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction } from '../audit-logs/entities/audit-log.entity';
import { AssetHistoryService } from './asset-history.service';
import { AssetHistoryAction } from './entities/asset-history-event.entity';
import { Department } from '../departments/entities/department.entity';
import { User } from '../users/entities/user.entity';
import { PublicUserRef, toPublicUserRef } from '../users/dto/public-user.dto';
import { BulkStatusDto } from './dto/bulk-status.dto';
import { BulkAssignDto } from './dto/bulk-assign.dto';
import { BulkDeleteDto } from './dto/bulk-delete.dto';
import { UpdateAssetStatusDto } from './dto/update-asset-status.dto';
import { TransferAssetDto } from './dto/transfer-asset.dto';

/** A domain event to publish once the transaction that produced it has committed. */
interface PendingEvent {
  name: 'asset.created' | 'asset.status_changed' | 'asset.transferred';
  payload: Record<string, unknown>;
}

type PendingAudit = Parameters<AuditLogsService['logAction']>[0];

/**
 * Side effects collected while a transaction runs and published only after it
 * commits. Emitting inside the callback told WebSocket clients (and any future
 * listener) about changes that a later failure then rolled back.
 */
interface SideEffects {
  events: PendingEvent[];
  audits: PendingAudit[];
}

const NO_SIDE_EFFECTS: SideEffects = { events: [], audits: [] };

export interface BulkResult {
  succeeded: string[];
  failed: { id: string; reason: string }[];
  skipped: string[];
}

/** Hard ceiling on list page size, enforced again here as defence in depth. */
const MAX_PAGE_SIZE = 100;
const PROTECTED_ASSET_FIELDS = [
  'id',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'assignedToUserId',
  'status',
  'assetTag',
  'publicTag',
  'departmentId',
] as const;

@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name);

  constructor(
    @InjectRepository(Asset)
    private readonly assetRepo: Repository<Asset>,
    private readonly lifecycle: AssetLifecycleService,
    private readonly audit: AuditLogsService,
    private readonly history: AssetHistoryService,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    @Optional()
    @Inject(CACHE_MANAGER)
    private readonly cacheManager?: Cache,
  ) {}

  private async invalidateReportsCache(): Promise<void> {
    await this.cacheManager?.del('reports:summary');
  }

  async findAll(query?: {
    search?: string;
    categoryId?: string;
    departmentId?: string;
    locationId?: string;
    status?: string;
    assignedToId?: string;
    page?: number;
    limit?: number;
    sortBy?: string;
    sortOrder?: string;
  }) {
    const page = query?.page || 1;
    const limit = Math.min(query?.limit || 20, MAX_PAGE_SIZE);
    const sort = resolveSort(
      query?.sortBy,
      query?.sortOrder,
      ASSET_SORT_COLUMNS,
      'createdAt',
    );
    const qb = this.assetRepo
      .createQueryBuilder('asset')
      .skip((page - 1) * limit)
      .take(limit)
      // `id` breaks ties so rows never move between pages.
      .orderBy(`asset.${sort.column}`, sort.order)
      .addOrderBy('asset.id', 'ASC');

    if (query?.search) {
      qb.andWhere(
        `(asset.name ILIKE :s ${LIKE_ESCAPE} OR asset.assetTag ILIKE :s ${LIKE_ESCAPE} OR asset.serialNumber ILIKE :s ${LIKE_ESCAPE})`,
        { s: containsPattern(query.search) },
      );
    }
    if (query?.categoryId)
      qb.andWhere('asset.categoryId = :c', { c: query.categoryId });
    if (query?.departmentId)
      qb.andWhere('asset.departmentId = :d', { d: query.departmentId });
    if (query?.locationId)
      qb.andWhere('asset.locationId = :l', { l: query.locationId });
    if (query?.status) {
      // The DTO validates the wire value, but direct callers (and old shared
      // links) can still send an alias such as ACTIVE/MAINTENANCE. Resolve it
      // to the canonical stored status exactly like updateStatus does.
      const status = this.lifecycle.normalizeStatus(query.status);
      qb.andWhere('asset.status = :st', { st: status });
    }
    if (query?.assignedToId)
      qb.andWhere('asset.assignedToUserId = :au', { au: query.assignedToId });

    const [items, total] = await qb.getManyAndCount();
    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findById(id: string) {
    const asset = await this.assetRepo.findOne({ where: { id } });
    if (!asset) throw new NotFoundException(`Asset ${id} not found`);
    return asset;
  }

  async create(dto: Partial<Asset> & { purchasePrice?: number }) {
    // The frontend sends `purchasePrice`; the column is `purchaseCost`.
    const { purchasePrice, ...rest } = dto;
    const assetTag = rest.assetTag || (await this.nextAssetTag());
    const asset = this.assetRepo.create({
      ...rest,
      purchaseCost: rest.purchaseCost ?? purchasePrice,
      assetTag,
    });
    const saved = await this.assetRepo.save(asset);
    await this.invalidateReportsCache();
    // Domain event: webhook subscriptions (and any other listener) learn that
    // an asset now exists. Emitted after the row is durably saved.
    this.eventEmitter.emit('asset.created', {
      id: saved.id,
      assetTag: saved.assetTag,
      name: saved.name,
    });
    return saved;
  }

  /** Next default tag. Counts soft-deleted rows so a used tag is not reissued. */
  private async nextAssetTag() {
    const count = await this.assetRepo.count({ withDeleted: true });
    return `AST-${String(count + 1).padStart(5, '0')}`;
  }

  async update(id: string, dto: Partial<Asset> & { purchasePrice?: number }) {
    const asset = await this.findById(id);
    // Never let a request body overwrite identity, audit, ownership or
    // lifecycle columns.
    const { purchasePrice, ...changes } = dto;
    if (purchasePrice !== undefined) changes.purchaseCost ??= purchasePrice;
    for (const field of PROTECTED_ASSET_FIELDS) delete changes[field];
    Object.assign(asset, changes);
    const saved = await this.assetRepo.save(asset);
    await this.invalidateReportsCache();
    return saved;
  }

  async delete(id: string) {
    const asset = await this.findById(id);
    const removed = await this.assetRepo.softRemove(asset);
    await this.invalidateReportsCache();
    return removed;
  }

  /** Load an asset with the relations the frontend detail cache expects. */
  async findDetail(
    id: string,
  ): Promise<Omit<Asset, 'assignedTo'> & { assignedTo: PublicUserRef | null }> {
    const asset = await this.assetRepo.findOne({
      where: { id },
      relations: ASSET_DETAIL_RELATIONS,
    });
    if (!asset) throw new NotFoundException(`Asset ${id} not found`);
    // `assignedTo` is loaded as a full User row; only its public fields may leave.
    return { ...asset, assignedTo: toPublicUserRef(asset.assignedTo) };
  }

  /**
   * Public scan lookup by asset id (UUID) or printed asset tag. Returns only
   * non-sensitive fields; unknown/soft-deleted assets are a 404.
   */
  async findPublicByScan(assetId: string): Promise<PublicAssetDto> {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        assetId,
      );
    // A public tag is checked first: a mistyped one is rejected with a clear
    // message instead of falling through to a lookup that can only say "not found".
    const publicTag = isUuid ? ({ ok: false, reason: 'format' } as const) : parsePublicTag(assetId);
    if (!publicTag.ok && publicTag.reason === 'checksum') {
      throw new BadRequestException(
        'The public asset tag is mistyped (checksum mismatch). Check the label and try again.',
      );
    }
    const asset = await this.assetRepo.findOne({
      where: isUuid
        ? { id: assetId }
        : publicTag.ok
          ? { publicTag: publicTag.tag }
          : { assetTag: assetId },
      relations: ['category', 'location'],
    });
    if (!asset) throw new NotFoundException('Asset not found');
    return toPublicAsset(asset);
  }

  /**
   * Gives the asset an optional public tag (idempotent: an asset keeps the tag it already has).
   * Returns the canonical and the display form.
   */
  async assignPublicTag(id: string): Promise<{ publicTag: string; display: string }> {
    const asset = await this.assetRepo.findOne({ where: { id } });
    if (!asset) throw new NotFoundException('Asset not found');
    if (!asset.publicTag) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = generatePublicTag();
        if (!(await this.assetRepo.findOne({ where: { publicTag: candidate } }))) {
          asset.publicTag = candidate;
          await this.assetRepo.save(asset);
          break;
        }
      }
      if (!asset.publicTag) throw new ConflictException('Could not allocate a public tag; try again.');
    }
    return { publicTag: asset.publicTag, display: formatPublicTag(asset.publicTag) };
  }

  /**
   * Publish what a committed transaction collected: domain events first, then
   * audit rows. An audit write that fails after the commit is logged rather than
   * thrown, because the change it describes has already been applied.
   */
  private async publish(effects: SideEffects) {
    await this.invalidateReportsCache();
    for (const event of effects.events) {
      this.eventEmitter.emit(event.name, event.payload);
    }
    for (const entry of effects.audits) {
      try {
        await this.audit.logAction(entry);
      } catch (err) {
        this.logger.error(
          `Failed to write audit log ${entry.action} for ${entry.entityType} ${entry.entityId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  async updateStatus(id: string, dto: UpdateAssetStatusDto, actorId?: string) {
    const newStatus = this.lifecycle.normalizeStatus(dto.status);

    const effects = await this.dataSource.transaction(
      async (manager): Promise<SideEffects> => {
        const asset = await manager.findOne(Asset, { where: { id } });
        if (!asset) throw new NotFoundException(`Asset ${id} not found`);

        const previousStatus = asset.status;
        if (previousStatus === newStatus) return NO_SIDE_EFFECTS;

        this.lifecycle.validateTransition(
          previousStatus as AssetStatus,
          newStatus,
        );

        asset.status = newStatus;
        await manager.save(asset);

        await this.history.record(
          {
            assetId: id,
            action: AssetHistoryAction.STATUS_CHANGED,
            description: dto.reason
              ? `Status changed from ${previousStatus} to ${newStatus}: ${dto.reason}`
              : `Status changed from ${previousStatus} to ${newStatus}`,
            previousValue: { status: previousStatus },
            newValue: { status: newStatus },
            performedById: actorId,
          },
          manager,
        );

        return {
          events: [
            {
              name: 'asset.status_changed',
              payload: {
                assetId: id,
                departmentId: asset.departmentId,
                previousStatus,
                newStatus,
              },
            },
          ],
          audits: [
            {
              action: AuditAction.STATUS_CHANGED,
              entityType: 'asset',
              entityId: id,
              actorId,
              previousValue: { status: previousStatus },
              newValue: { status: newStatus, reason: dto.reason },
            },
          ],
        };
      },
    );

    await this.publish(effects);
    return this.findDetail(id);
  }

  async transfer(id: string, dto: TransferAssetDto, actorId?: string) {
    // `null` is a meaningful assignedToId (unassign), so test for presence not truthiness
    const targetsDepartment = dto.departmentId !== undefined;
    const targetsAssignee = dto.assignedToId !== undefined;
    if (!targetsDepartment && !targetsAssignee) {
      throw new BadRequestException(
        'At least one of departmentId or assignedToId is required',
      );
    }

    const note = dto.note ?? dto.notes;

    const effects = await this.dataSource.transaction(
      async (manager): Promise<SideEffects> => {
        const asset = await manager.findOne(Asset, { where: { id } });
        if (!asset) throw new NotFoundException(`Asset ${id} not found`);

        if (dto.departmentId) {
          const department = await manager.findOne(Department, {
            where: { id: dto.departmentId },
          });
          if (!department) {
            throw new BadRequestException(
              `Department ${dto.departmentId} not found`,
            );
          }
        }
        if (dto.assignedToId) {
          const user = await manager.findOne(User, {
            where: { id: dto.assignedToId },
          });
          if (!user) {
            throw new BadRequestException(`User ${dto.assignedToId} not found`);
          }
        }

        const previous = {
          departmentId: asset.departmentId ?? null,
          assignedToId: asset.assignedToUserId ?? null,
          status: asset.status,
        };

        if (dto.departmentId !== undefined)
          asset.departmentId = dto.departmentId;
        if (targetsAssignee) {
          const assignedToId = dto.assignedToId ?? null;
          asset.assignedToUserId = assignedToId;
          // Assigning a holder flips the asset to ASSIGNED; clearing it frees the asset.
          const derivedStatus = assignedToId
            ? AssetStatus.ASSIGNED
            : AssetStatus.AVAILABLE;
          if (
            previous.assignedToId !== assignedToId &&
            asset.status !== derivedStatus
          ) {
            this.lifecycle.validateTransition(
              asset.status as AssetStatus,
              derivedStatus,
            );
            asset.status = derivedStatus;
          }
        }

        await manager.save(asset);

        const next = {
          departmentId: asset.departmentId ?? null,
          assignedToId: asset.assignedToUserId ?? null,
          status: asset.status,
        };

        await this.history.record(
          {
            assetId: id,
            action: AssetHistoryAction.TRANSFERRED,
            description: this.describeTransfer(previous, next, note),
            previousValue: previous,
            newValue: next,
            performedById: actorId,
          },
          manager,
        );

        return {
          events: [
            {
              name: 'asset.transferred',
              payload: { assetId: id, previous, new: next, actorId },
            },
          ],
          audits: [
            {
              // The audit action enum has no TRANSFERRED value; the change is
              // described by the previous/new values.
              action: AuditAction.UPDATED,
              entityType: 'asset',
              entityId: id,
              actorId,
              previousValue: previous,
              newValue: { ...next, note },
            },
          ],
        };
      },
    );

    await this.publish(effects);
    return this.findDetail(id);
  }

  private describeTransfer(
    previous: { departmentId: string | null; assignedToId: string | null },
    next: { departmentId: string | null; assignedToId: string | null },
    note?: string,
  ) {
    const parts: string[] = [];
    if (previous.departmentId !== next.departmentId) {
      parts.push(
        `department ${previous.departmentId ?? 'none'} → ${next.departmentId ?? 'none'}`,
      );
    }
    if (previous.assignedToId !== next.assignedToId) {
      parts.push(
        `assignee ${previous.assignedToId ?? 'none'} → ${next.assignedToId ?? 'none'}`,
      );
    }
    const summary = parts.length
      ? `Asset transferred: ${parts.join(', ')}`
      : 'Asset transfer recorded with no field changes';
    return note ? `${summary}. Note: ${note}` : summary;
  }

  async bulkStatus(dto: BulkStatusDto, actorId?: string): Promise<BulkResult> {
    const succeeded: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    const skipped: string[] = [];
    // Same normalisation as the single-asset endpoint.
    const target = this.lifecycle.normalizeStatus(dto.status);

    for (const id of dto.ids) {
      const effects = await this.dataSource.transaction(
        async (manager): Promise<SideEffects> => {
          const asset = await manager.findOne(Asset, { where: { id } });
          if (!asset) {
            failed.push({ id, reason: 'Asset not found' });
            return NO_SIDE_EFFECTS;
          }
          if (asset.status === target) {
            skipped.push(id);
            return NO_SIDE_EFFECTS;
          }
          try {
            this.lifecycle.validateTransition(
              asset.status as AssetStatus,
              target,
            );
          } catch (err: any) {
            failed.push({
              id,
              reason: err.message || 'Invalid status transition',
            });
            return NO_SIDE_EFFECTS;
          }
          const previousStatus = asset.status;
          asset.status = target;
          await manager.save(asset);
          await this.history.record(
            {
              assetId: id,
              action: AssetHistoryAction.STATUS_CHANGED,
              description: `Status changed from ${previousStatus} to ${target}`,
              previousValue: { status: previousStatus },
              newValue: { status: target },
              performedById: actorId,
            },
            manager,
          );
          succeeded.push(id);
          return {
            events: [
              {
                name: 'asset.status_changed',
                payload: {
                  assetId: id,
                  departmentId: asset.departmentId,
                  previousStatus,
                  newStatus: target,
                },
              },
            ],
            audits: [
              {
                action: AuditAction.STATUS_CHANGED,
                entityType: 'asset',
                entityId: id,
                actorId,
                previousValue: { status: previousStatus },
                newValue: { status: target },
              },
            ],
          };
        },
      );
      await this.publish(effects);
    }

    return { succeeded, failed, skipped };
  }

  async bulkAssign(dto: BulkAssignDto, actorId?: string): Promise<BulkResult> {
    if (!dto.userId && !dto.departmentId) {
      throw new BadRequestException(
        'At least one of userId or departmentId is required',
      );
    }

    // Check the targets once, before any row is touched.
    await this.dataSource.transaction(async (manager) => {
      if (
        dto.userId &&
        !(await manager.findOne(User, { where: { id: dto.userId } }))
      ) {
        throw new NotFoundException(`User ${dto.userId} not found`);
      }
      if (
        dto.departmentId &&
        !(await manager.findOne(Department, {
          where: { id: dto.departmentId },
        }))
      ) {
        throw new NotFoundException(`Department ${dto.departmentId} not found`);
      }
    });

    const succeeded: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    const skipped: string[] = [];

    for (const id of dto.ids) {
      const effects = await this.dataSource.transaction(
        async (manager): Promise<SideEffects> => {
          const asset = await manager.findOne(Asset, { where: { id } });
          if (!asset) {
            failed.push({ id, reason: 'Asset not found' });
            return NO_SIDE_EFFECTS;
          }
          const previousStatus = asset.status;
          try {
            this.lifecycle.validateTransition(
              previousStatus as AssetStatus,
              AssetStatus.ASSIGNED,
            );
          } catch (err: any) {
            failed.push({ id, reason: err.message });
            return NO_SIDE_EFFECTS;
          }
          const previous = {
            assignedToUserId: asset.assignedToUserId ?? null,
            departmentId: asset.departmentId ?? null,
          };
          if (dto.userId) asset.assignedToUserId = dto.userId;
          if (dto.departmentId) asset.departmentId = dto.departmentId;
          asset.status = AssetStatus.ASSIGNED;
          await manager.save(asset);
          if (previousStatus !== AssetStatus.ASSIGNED) {
            await this.history.record(
              {
                assetId: id,
                action: AssetHistoryAction.STATUS_CHANGED,
                description: `Status changed from ${previousStatus} to ${AssetStatus.ASSIGNED}`,
                previousValue: { status: previousStatus },
                newValue: { status: AssetStatus.ASSIGNED },
                performedById: actorId,
              },
              manager,
            );
          }
          const next = {
            assignedToUserId: asset.assignedToUserId ?? null,
            departmentId: asset.departmentId ?? null,
          };
          await this.history.record(
            {
              assetId: id,
              action: AssetHistoryAction.TRANSFERRED,
              description: 'Bulk assignment update',
              previousValue: previous,
              newValue: next,
              performedById: actorId,
            },
            manager,
          );
          succeeded.push(id);
          return {
            events: [],
            audits: [
              {
                action: AuditAction.UPDATED,
                entityType: 'asset',
                entityId: id,
                actorId,
                previousValue: previous,
                newValue: next,
              },
            ],
          };
        },
      );
      await this.publish(effects);
    }

    return { succeeded, failed, skipped };
  }

  async bulkDelete(dto: BulkDeleteDto, actorId?: string): Promise<BulkResult> {
    const succeeded: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    const skipped: string[] = [];

    for (const id of dto.ids) {
      const effects = await this.dataSource.transaction(
        async (manager): Promise<SideEffects> => {
          const asset = await manager.findOne(Asset, { where: { id } });
          if (!asset) {
            failed.push({ id, reason: 'Asset not found' });
            return NO_SIDE_EFFECTS;
          }
          await manager.softRemove(asset);
          // The history action enum has no DELETED value, so the deletion is
          // recorded as an UPDATED event that says what happened.
          await this.history.record(
            {
              assetId: id,
              action: AssetHistoryAction.UPDATED,
              description: 'Asset deleted (bulk soft delete)',
              performedById: actorId,
            },
            manager,
          );
          succeeded.push(id);
          return {
            events: [],
            audits: [
              {
                action: AuditAction.DELETED,
                entityType: 'asset',
                entityId: id,
                actorId,
              },
            ],
          };
        },
      );
      await this.publish(effects);
    }

    return { succeeded, failed, skipped };
  }
}
