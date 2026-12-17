import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { SelectQueryBuilder } from 'typeorm';
import { DepreciationSchedulerService } from './depreciation-scheduler.service';
import { DepreciationService } from './depreciation.service';
import { Asset } from '../assets/entities/asset.entity';
import { DepreciationPosting } from './entities/depreciation-posting.entity';

/** Minimal asset factory for the tests below. */
function makeAsset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 'asset-1',
    assetTag: 'TAG-001',
    name: 'Test Asset',
    status: 'AVAILABLE',
    depreciationMethod: 'STRAIGHT_LINE',
    usefulLifeMonths: 24,
    purchaseDate: new Date(Date.now() - 1000 * 60 * 60 * 24 * 400), // ~13 months ago
    deletedAt: undefined,
    ...overrides,
  } as unknown as Asset;
}

describe('DepreciationSchedulerService', () => {
  let scheduler: DepreciationSchedulerService;

  /** Tracks what the query builder filter was called with */
  const qbMock = {
    _inactive: [] as string[],
    _softDeleted: false,
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
  };

  const insertBuilderMock = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    orIgnore: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({}),
  };

  const assetRepoMock = {
    createQueryBuilder: jest.fn().mockReturnValue(qbMock),
  };

  const postingRepoMock = {
    createQueryBuilder: jest.fn().mockReturnValue(insertBuilderMock),
  };

  const depreciationServiceMock = {
    getSchedule: jest.fn().mockReturnValue([
      { month: 1, depreciation: 100, bookValue: 900 },
      { month: 2, depreciation: 100, bookValue: 800 },
    ]),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    insertBuilderMock.execute.mockResolvedValue({});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DepreciationSchedulerService,
        {
          provide: getRepositoryToken(Asset),
          useValue: assetRepoMock,
        },
        {
          provide: getRepositoryToken(DepreciationPosting),
          useValue: postingRepoMock,
        },
        {
          provide: DepreciationService,
          useValue: depreciationServiceMock,
        },
      ],
    }).compile();

    scheduler = module.get<DepreciationSchedulerService>(
      DepreciationSchedulerService,
    );
  });

  it('filters out DISPOSED, RETIRED and LOST assets from the query (issue #1918)', async () => {
    qbMock.getMany.mockResolvedValue([]);

    await scheduler.postMonthlyDepreciation();

    // andWhere must be called with the inactive-status filter
    const inactiveCall = (qbMock.andWhere.mock.calls as [string, object][]).find(
      ([sql]) => sql.includes('inactive'),
    );
    expect(inactiveCall).toBeDefined();
    const params = inactiveCall![1] as { inactive: string[] };
    expect(params.inactive).toEqual(
      expect.arrayContaining(['DISPOSED', 'RETIRED', 'LOST']),
    );
  });

  it('filters out soft-deleted assets (issue #1918)', async () => {
    qbMock.getMany.mockResolvedValue([]);

    await scheduler.postMonthlyDepreciation();

    const softDeleteCall = (qbMock.andWhere.mock.calls as [string][]).find(
      ([sql]) => sql.includes('deletedAt'),
    );
    expect(softDeleteCall).toBeDefined();
  });

  it('uses orIgnore() so a second run does not duplicate the posting (issue #1917)', async () => {
    qbMock.getMany.mockResolvedValue([makeAsset()]);

    await scheduler.postMonthlyDepreciation();

    expect(insertBuilderMock.orIgnore).toHaveBeenCalled();
  });

  it('calls execute() once per eligible asset', async () => {
    const assets = [makeAsset({ id: 'a1' }), makeAsset({ id: 'a2' })];
    qbMock.getMany.mockResolvedValue(assets);

    await scheduler.postMonthlyDepreciation();

    expect(insertBuilderMock.execute).toHaveBeenCalledTimes(2);
  });

  it('skips assets without usefulLifeMonths or purchaseDate', async () => {
    const assets = [
      makeAsset({ usefulLifeMonths: undefined }),
      makeAsset({ purchaseDate: undefined }),
    ];
    qbMock.getMany.mockResolvedValue(assets);

    await scheduler.postMonthlyDepreciation();

    expect(insertBuilderMock.execute).not.toHaveBeenCalled();
  });
});
