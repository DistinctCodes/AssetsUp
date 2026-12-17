import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import {
  AssetTransfer,
  TransferStatus,
} from './entities/asset-transfer.entity';
import { PaginationQueryDto, PaginatedResponse } from '../common/dto/pagination.dto';
import { Asset } from '../assets/entities/asset.entity';
import { AssetHistoryService } from '../assets/asset-history.service';
import {
  AssetLifecycleService,
  AssetStatus,
} from '../assets/asset-lifecycle.service';
import { AssetHistoryAction } from '../assets/entities/asset-history-event.entity';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction } from '../audit-logs/entities/audit-log.entity';

@Injectable()
export class TransfersService {
  constructor(
    @InjectRepository(AssetTransfer)
    private readonly transferRepo: Repository<AssetTransfer>,
    @InjectRepository(Asset)
    private readonly assetRepo: Repository<Asset>,
    @Optional() private readonly events?: EventEmitter2,
    private readonly history?: AssetHistoryService,
    private readonly audit?: AuditLogsService,
  ) {}

  private readonly lifecycle = new AssetLifecycleService();

  async findAll(
    query: PaginationQueryDto & {
      requestedByUserId?: string;
      status?: TransferStatus;
    },
  ): Promise<PaginatedResponse<AssetTransfer>> {
    const { page = 1, limit = 20, requestedByUserId, status } = query;
    const where: Record<string, unknown> = {};
    if (requestedByUserId) where.requestedByUserId = requestedByUserId;
    if (status) where.status = status;
    const [items, total] = await this.transferRepo.findAndCount({
      where,
      skip: (page - 1) * limit,
      take: limit,
      order: { createdAt: 'DESC' },
    });
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findById(id: string) {
    const tr = await this.transferRepo.findOne({ where: { id } });
    if (!tr) throw new NotFoundException(`Transfer ${id} not found`);
    return tr;
  }

  async create(dto: Partial<AssetTransfer>) {
    const tr = this.transferRepo.create({
      ...dto,
      status: TransferStatus.PENDING,
    });
    const saved = await this.transferRepo.save(tr);
    this.events?.emit('transfer.requested', { transfer: saved });
    return saved;
  }

  async approve(id: string, approverUserId: string) {
    const tr = await this.findPending(id, 'approved');
    if (tr.requestedByUserId === approverUserId) {
      throw new ForbiddenException('You cannot approve your own transfer');
    }

    await this.transferRepo.manager.transaction(async (manager) => {
      await this.transition(manager, id, TransferStatus.PENDING, {
        status: TransferStatus.APPROVED,
        approvedByUserId: approverUserId,
      });

      const asset = await manager.findOneBy(Asset, { id: tr.assetId });
      if (!asset) throw new NotFoundException(`Asset ${tr.assetId} not found`);
      await this.moveAsset(
        manager,
        asset,
        AssetStatus.IN_TRANSIT,
        tr,
        approverUserId,
        'Transfer approved; asset in transit',
      );
    });

    await this.logAudit(tr, TransferStatus.APPROVED, approverUserId);
    const approved = await this.findById(id);
    this.events?.emit('transfer.approved', { transfer: approved });
    return approved;
  }

  async reject(id: string, reason: string, actorId?: string) {
    const tr = await this.findPending(id, 'rejected');
    await this.transferRepo.manager.transaction((manager) =>
      this.transition(manager, id, TransferStatus.PENDING, {
        status: TransferStatus.REJECTED,
        rejectionReason: reason,
      }),
    );
    await this.logAudit(tr, TransferStatus.REJECTED, actorId);
    const rejected = await this.findById(id);
    this.events?.emit('transfer.rejected', { transfer: rejected });
    return rejected;
  }

  /** Only the requester or an admin may cancel. */
  async cancel(id: string, actor: { id: string; role?: string }) {
    const tr = await this.findById(id);
    if (tr.requestedByUserId !== actor.id && actor.role !== 'ADMIN') {
      throw new ForbiddenException(
        'Only the requester or an admin can cancel this transfer',
      );
    }
    if (tr.status !== TransferStatus.PENDING) {
      throw new BadRequestException('Only pending transfers can be cancelled');
    }
    await this.transferRepo.manager.transaction((manager) =>
      this.transition(manager, id, TransferStatus.PENDING, {
        status: TransferStatus.CANCELLED,
      }),
    );
    await this.logAudit(tr, TransferStatus.CANCELLED, actor.id);
    return this.findById(id);
  }

  async complete(id: string, actorId?: string) {
    const tr = await this.findById(id);
    if (tr.status !== TransferStatus.APPROVED) {
      throw new BadRequestException(
        'Only approved transfers can be completed',
      );
    }
    await this.transferRepo.manager.transaction(async (manager) => {
      await this.transition(manager, id, TransferStatus.APPROVED, {
        status: TransferStatus.COMPLETED,
      });
      const asset = await manager.findOneBy(Asset, { id: tr.assetId });
      if (!asset) throw new NotFoundException(`Asset ${tr.assetId} not found`);
      asset.departmentId = tr.toDepartmentId;
      // The assignee is untouched in transit, so it gives the earlier status.
      await this.moveAsset(
        manager,
        asset,
        asset.assignedToUserId ? AssetStatus.ASSIGNED : AssetStatus.AVAILABLE,
        tr,
        actorId,
        'Transfer completed',
      );
    });
    await this.logAudit(tr, TransferStatus.COMPLETED, actorId);
    return this.findById(id);
  }

  private async findPending(id: string, verb: string) {
    const tr = await this.findById(id);
    if (tr.status !== TransferStatus.PENDING) {
      throw new BadRequestException(`Only pending transfers can be ${verb}`);
    }
    return tr;
  }

  /**
   * Changes a transfer only if it is still in `from`, so of two concurrent
   * requests exactly one wins.
   */
  private async transition(
    manager: EntityManager,
    id: string,
    from: TransferStatus,
    changes: Partial<AssetTransfer>,
  ) {
    const result = await manager.update(
      AssetTransfer,
      { id, status: from },
      changes,
    );
    if (!result.affected) {
      throw new ConflictException('This transfer was already processed');
    }
  }

  private async moveAsset(
    manager: EntityManager,
    asset: Asset,
    status: AssetStatus,
    tr: AssetTransfer,
    actorId: string | undefined,
    description: string,
  ) {
    const previous = {
      status: asset.status,
      departmentId: asset.departmentId,
    };
    this.lifecycle.validateTransition(asset.status as AssetStatus, status);
    asset.status = status;
    await manager.save(asset);
    await this.history?.record(
      {
        assetId: asset.id,
        action: AssetHistoryAction.TRANSFERRED,
        description,
        previousValue: previous,
        newValue: {
          status,
          departmentId: asset.departmentId,
          toDepartmentId: tr.toDepartmentId,
        },
        performedById: actorId,
      },
      manager,
    );
  }

  private async logAudit(
    tr: AssetTransfer,
    status: TransferStatus,
    actorId?: string,
  ) {
    await this.audit?.logAction({
      action: AuditAction.STATUS_CHANGED,
      entityType: 'AssetTransfer',
      entityId: tr.id,
      actorId,
      previousValue: { status: tr.status },
      newValue: { status },
    });
  }
}
