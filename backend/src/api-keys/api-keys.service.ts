import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import { ApiKey } from './entities/api-key.entity';

/** Default lifetime applied when `generate` isn't given an explicit expiry. */
const DEFAULT_API_KEY_TTL_DAYS = 90;

/** Shape the developer settings page renders for one key. */
export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string | null;
  scopes: string[];
  isActive: boolean;
  expiresAt: Date | null;
  lastUsed?: Date | null;
  createdAt: Date;
}

/**
 * API keys for programmatic access: create, list and revoke. Only the hash of a
 * key is stored; the raw key is returned once at creation and never again.
 */
@Injectable()
export class ApiKeysService {
  constructor(
    @InjectRepository(ApiKey)
    private readonly keyRepo: Repository<ApiKey>,
  ) {}

  hash(rawKey: string): string {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
  }

  /**
   * Generate the next raw key and its storable record. The caller persists the
   * record; the raw key travels to the client exactly once.
   *
   * @param expiresAt - When the key should stop being valid. Defaults to
   *   `DEFAULT_API_KEY_TTL_DAYS` from now; pass `null` explicitly for a
   *   non-expiring key.
   */
  generate(
    name: string,
    scopes: string[] = [],
    expiresAt: Date | null | undefined = new Date(
      Date.now() + DEFAULT_API_KEY_TTL_DAYS * 24 * 60 * 60 * 1000,
    ),
  ): { rawKey: string; record: Omit<ApiKey, 'id'> } {
    const rawKey = `ak_${crypto.randomBytes(24).toString('hex')}`;
    return {
      rawKey,
      record: {
        name,
        keyHash: this.hash(rawKey),
        prefix: rawKey.slice(0, 7),
        scopes,
        revokedAt: null,
        lastUsedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        expiresAt: expiresAt ?? null,
      },
    };
  }

  /** Whether a presented raw key matches a stored, non-revoked, non-expired key. */
  isValid(rawKey: string, keys: ApiKey[]): boolean {
    const hash = this.hash(rawKey);
    const now = new Date();
    return keys.some(
      (k) =>
        k.keyHash === hash &&
        k.revokedAt === null &&
        (k.expiresAt === null || k.expiresAt > now),
    );
  }

  /** Whether a specific key record is currently expired (and not revoked already). */
  isExpired(key: ApiKey): boolean {
    return key.expiresAt !== null && key.expiresAt <= new Date();
  }

  /** The raw key authenticating the request, or `null` when it must be rejected. */
  async validate(rawKey: string): Promise<ApiKey | null> {
    const keys = await this.keyRepo.find();
    const hash = this.hash(rawKey);
    const match = keys.find((k) => k.keyHash === hash);
    if (!match || !this.isValid(rawKey, [match])) return null;
    // Best-effort usage stamp: an audit of "last used" must never reject an
    // otherwise valid request.
    try {
      match.lastUsedAt = new Date();
      await this.keyRepo.save(match);
    } catch {
      // ignore: lastUsedAt is advisory
    }
    return match;
  }

  async list(): Promise<ApiKeyView[]> {
    const keys = await this.keyRepo.find({ order: { createdAt: 'DESC' } });
    return keys.map((key) => this.toView(key));
  }

  /** Persist a new key and return it together with the one-time raw secret. */
  async create(
    name: string,
    scopes: string[] = [],
    expiresAt?: string | null,
  ): Promise<{ key: ApiKeyView; secret: string }> {
    const expiry =
      expiresAt === undefined || expiresAt === null ? undefined : new Date(expiresAt);
    const { rawKey, record } = this.generate(name, scopes, expiry);
    const saved = await this.keyRepo.save(this.keyRepo.create(record));
    return { key: this.toView(saved), secret: rawKey };
  }

  async revoke(id: string): Promise<ApiKeyView> {
    const key = await this.keyRepo.findOne({ where: { id } });
    if (!key) throw new NotFoundException(`API key ${id} not found`);
    key.revokedAt = new Date();
    const saved = await this.keyRepo.save(key);
    return this.toView(saved);
  }

  toView(key: ApiKey): ApiKeyView {
    return {
      id: key.id,
      name: key.name,
      prefix: key.prefix ?? null,
      scopes: key.scopes ?? [],
      isActive: key.revokedAt === null && !this.isExpired(key),
      expiresAt: key.expiresAt,
      lastUsed: key.lastUsedAt,
      createdAt: key.createdAt,
    };
  }
}
