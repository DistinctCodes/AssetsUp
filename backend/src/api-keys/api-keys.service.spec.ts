import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ApiKey } from './entities/api-key.entity';
import { ApiKeysService } from './api-keys.service';
import { ApiKeyGuard } from './api-key.guard';

describe('ApiKeysService', () => {
  let service: ApiKeysService;
  const saved: Record<string, unknown>[] = [];
  const repo = {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn((entity) => entity),
    save: jest.fn(async (entity) => {
      saved.push(entity);
      return entity;
    }),
  } as unknown as Repository<ApiKey>;

  const record = (id: string, overrides: Partial<ApiKey> = {}): ApiKey =>
    ({
      id,
      name: `key-${id}`,
      keyHash: '',
      prefix: 'ak_1234',
      scopes: ['assets:read'],
      revokedAt: null,
      expiresAt: null,
      lastUsedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    }) as ApiKey;

  const hashOf = (raw: string) => service.hash(raw);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        ApiKeysService,
        { provide: getRepositoryToken(ApiKey), useValue: repo },
      ],
    }).compile();
    service = moduleRef.get(ApiKeysService);
  });

  beforeEach(() => {
    saved.length = 0;
    jest.resetAllMocks();
    (repo.create as jest.Mock).mockImplementation((entity) => entity);
    (repo.save as jest.Mock).mockImplementation(async (entity) => {
      saved.push(entity);
      return entity;
    });
  });

  it('hashes raw keys with sha256', () => {
    expect(service.hash('ak_test')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('generates a key record whose hash matches the raw secret', () => {
    const { rawKey, record: created } = service.generate(
      'CI',
      ['assets:read'],
      null,
    );
    expect(rawKey).toMatch(/^ak_[0-9a-f]{48}$/);
    expect(created.keyHash).toBe(service.hash(rawKey));
    expect(created.revokedAt).toBeNull();
    expect(created.expiresAt).toBeNull();
    expect(created.scopes).toEqual(['assets:read']);
  });

  it('rejects revoked and expired keys but accepts live ones', () => {
    const raw = 'ak_live';
    const live = record('1', { keyHash: hashOf(raw) });
    const revoked = record('2', {
      keyHash: hashOf(raw),
      revokedAt: new Date(),
    });
    const expired = record('3', {
      keyHash: hashOf(raw),
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(service.isValid(raw, [live])).toBe(true);
    expect(service.isValid(raw, [revoked])).toBe(false);
    expect(service.isValid(raw, [expired])).toBe(false);
    expect(service.isValid('ak_other', [live])).toBe(false);
  });

  it('validates a presented key against persisted hashes', async () => {
    const raw = 'ak_live';
    (repo.find as jest.Mock).mockResolvedValue([
      record('1', { keyHash: hashOf(raw) }),
    ]);
    const key = await service.validate(raw);
    expect(key?.id).toBe('1');
    expect(saved).toHaveLength(1);
  });

  it('returns null for an unknown key', async () => {
    (repo.find as jest.Mock).mockResolvedValue([]);
    expect(await service.validate('ak_missing')).toBeNull();
  });

  it('creates a key and returns the raw secret exactly once', async () => {
    const created = await service.create('CI', ['assets:read'], null);
    expect(created.key.name).toBe('CI');
    expect(created.key.isActive).toBe(true);
    expect(created.secret).toMatch(/^ak_/);
    expect(saved[0]).not.toHaveProperty('rawKey');
  });

  it('revokes a key so it no longer validates', async () => {
    (repo.findOne as jest.Mock).mockResolvedValue(record('1'));
    const view = await service.revoke('1');
    expect(view.isActive).toBe(false);
    expect(saved[0]).toMatchObject({ revokedAt: expect.any(Date) });
  });

  it('throws NotFound when revoking an unknown key', async () => {
    (repo.findOne as jest.Mock).mockResolvedValue(null);
    await expect(service.revoke('missing')).rejects.toThrow(NotFoundException);
  });

  it('never exposes keyHash in the list view', async () => {
    (repo.find as jest.Mock).mockResolvedValue([record('1')]);
    const [view] = await service.list();
    expect(view.id).toBe('1');
    expect(Object.keys(view)).not.toContain('keyHash');
  });
});

describe('ApiKeyGuard', () => {
  it('accepts a valid key and rejects everything else', async () => {
    const service = {
      validate: jest
        .fn()
        .mockResolvedValueOnce({ id: '1' })
        .mockResolvedValueOnce(null),
    };
    const guard = new ApiKeyGuard(service as never);
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }),
    } as never;
    await expect(guard.canActivate(context)).rejects.toThrow('Missing API key');

    const withKey = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'x-api-key': ['ak_x'] } }),
      }),
    } as never;
    await expect(guard.canActivate(withKey)).resolves.toBe(true);

    const badKey = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'x-api-key': 'ak_bad' } }),
      }),
    } as never;
    await expect(guard.canActivate(badKey)).rejects.toThrow('Invalid API key');
  });
});
