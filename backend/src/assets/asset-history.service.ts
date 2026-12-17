import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { LIKE_ESCAPE, containsPattern } from '../common/utils/list-query';
import {
  AssetHistoryAction,
  AssetHistoryEvent,
} from './entities/asset-history-event.entity';
import { PublicUserRef, toPublicUserRef } from '../users/dto/public-user.dto';

export interface RecordHistoryInput {
  assetId: string;
  action: AssetHistoryAction;
  description: string;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  performedById?: string;
}

/** A history event as returned by the API: `performedBy` is the public user ref only. */
export type AssetHistoryEntry = Omit<AssetHistoryEvent, 'performedBy'> & {
  performedBy: PublicUserRef | null;
};

export interface AssetHistoryFilters {
  action?: AssetHistoryAction;
  startDate?: string;
  endDate?: string;
  search?: string;
}

@Injectable()
export class AssetHistoryService {
  constructor(
    @InjectRepository(AssetHistoryEvent)
    private readonly historyRepo: Repository<AssetHistoryEvent>,
  ) {}

  /**
   * Persist a history event. Pass `manager` to enlist the write in the caller's
   * transaction so the event and the asset mutation commit together.
   */
  async record(
    input: RecordHistoryInput,
    manager?: EntityManager,
  ): Promise<AssetHistoryEvent> {
    const repo = manager
      ? manager.getRepository(AssetHistoryEvent)
      : this.historyRepo;
    const event = repo.create({
      assetId: input.assetId,
      action: input.action,
      description: input.description,
      previousValue: input.previousValue ?? null,
      newValue: input.newValue ?? null,
      performedById: input.performedById,
    });
    return repo.save(event);
  }

  async findByAsset(
    assetId: string,
    filters?: AssetHistoryFilters,
    page = 1,
    limit = 20,
  ): Promise<{
    data: AssetHistoryEntry[];
    total: number;
    page: number;
    limit: number;
  }> {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(Math.max(1, Number(limit) || 20), 100);

    const qb = this.historyRepo
      .createQueryBuilder('event')
      .leftJoinAndSelect('event.performedBy', 'performedBy')
      .where('event.assetId = :assetId', { assetId });

    if (filters?.action) {
      qb.andWhere('event.action = :action', { action: filters.action });
    }
    if (filters?.startDate) {
      qb.andWhere('event.createdAt >= :start', {
        start: new Date(filters.startDate),
      });
    }
    if (filters?.endDate) {
      qb.andWhere('event.createdAt <= :end', {
        end: new Date(filters.endDate),
      });
    }
    if (filters?.search) {
      qb.andWhere(`event.description ILIKE :search ${LIKE_ESCAPE}`, {
        search: containsPattern(filters.search),
      });
    }

    const [events, total] = await qb
      .orderBy('event.createdAt', 'DESC')
      .addOrderBy('event.id', 'ASC')
      .skip((safePage - 1) * safeLimit)
      .take(safeLimit)
      .getManyAndCount();

    return {
      data: events.map((event) => ({
        ...event,
        performedBy: toPublicUserRef(event.performedBy),
      })),
      total,
      page: safePage,
      limit: safeLimit,
    };
  }
}
