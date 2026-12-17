import { Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Asset } from '../assets/entities/asset.entity';
import { AssetDocument } from '../assets/entities/asset-document.entity';
import { User } from '../users/entities/user.entity';
import { containsPattern, LIKE_ESCAPE } from '../common/utils/list-query';
import { normalizeSearchQuery } from './kike-global-search-query.helper';

export type SearchType = 'assets' | 'users' | 'documents';

export interface SearchHit {
  type: SearchType;
  id: string;
  label: string;
  subtitle?: string;
  href?: string;
}

export interface SearchResults {
  query: string;
  results: Record<SearchType, SearchHit[]>;
}

/**
 * Cross-entity search across assets, users and documents.
 */
@Injectable()
export class SearchService {
  constructor(
    @Optional()
    @InjectRepository(Asset)
    private readonly assetRepo?: Repository<Asset>,
    @Optional()
    @InjectRepository(User)
    private readonly userRepo?: Repository<User>,
    @Optional()
    @InjectRepository(AssetDocument)
    private readonly documentRepo?: Repository<AssetDocument>,
  ) {}

  async search(
    query: string,
    types: SearchType[] = ['assets', 'users', 'documents'],
    limit = 10,
  ): Promise<SearchResults> {
    const normalized = normalizeSearchQuery(query);
    const boundedLimit = Math.min(Math.max(limit || 10, 1), 50);
    const wanted = new Set(types);
    return {
      query,
      results: {
        assets: wanted.has('assets')
          ? await this.searchAssets(normalized, boundedLimit)
          : [],
        users: wanted.has('users')
          ? await this.searchUsers(normalized, boundedLimit)
          : [],
        documents: wanted.has('documents')
          ? await this.searchDocuments(normalized, boundedLimit)
          : [],
      },
    };
  }

  private async searchAssets(query: string, limit: number): Promise<SearchHit[]> {
    if (!query || !this.assetRepo) return [];
    const pattern = containsPattern(query);
    const rows = await this.assetRepo
      .createQueryBuilder('asset')
      .select(['asset.id', 'asset.name', 'asset.assetTag', 'asset.serialNumber'])
      .where(
        `(asset.name ILIKE :pattern ${LIKE_ESCAPE} OR asset."assetTag" ILIKE :pattern ${LIKE_ESCAPE} OR asset."serialNumber" ILIKE :pattern ${LIKE_ESCAPE})`,
        { pattern },
      )
      .orderBy('asset.name', 'ASC')
      .take(limit)
      .getMany();

    return rows.map((a) => ({
      type: 'assets',
      id: a.id,
      label: a.name,
      subtitle: a.serialNumber ? `${a.assetTag} · ${a.serialNumber}` : a.assetTag,
      href: `/assets/${a.id}`,
    }));
  }

  private async searchUsers(query: string, limit: number): Promise<SearchHit[]> {
    if (!query || !this.userRepo) return [];
    const pattern = containsPattern(query);
    const rows = await this.userRepo
      .createQueryBuilder('user')
      .select(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
      .where(
        `(user."firstName" ILIKE :pattern ${LIKE_ESCAPE} OR user."lastName" ILIKE :pattern ${LIKE_ESCAPE} OR user.email ILIKE :pattern ${LIKE_ESCAPE})`,
        { pattern },
      )
      .orderBy('user.firstName', 'ASC')
      .take(limit)
      .getMany();

    return rows.map((u) => ({
      type: 'users',
      id: u.id,
      label: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.email,
      subtitle: u.email,
      href: `/users/${u.id}`,
    }));
  }

  private async searchDocuments(
    query: string,
    limit: number,
  ): Promise<SearchHit[]> {
    if (!query || !this.documentRepo) return [];
    const pattern = containsPattern(query);
    const rows = await this.documentRepo
      .createQueryBuilder('doc')
      .select(['doc.id', 'doc.assetId', 'doc.title', 'doc.fileType'])
      .where(`doc.title ILIKE :pattern ${LIKE_ESCAPE}`, { pattern })
      .orderBy('doc.createdAt', 'DESC')
      .take(limit)
      .getMany();

    return rows.map((d) => ({
      type: 'documents',
      id: d.id,
      label: d.title,
      subtitle: d.fileType ?? 'document',
      href: `/assets/${d.assetId}`,
    }));
  }
}
