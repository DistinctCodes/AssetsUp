import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Asset } from '../assets/entities/asset.entity';
import { Category } from '../categories/entities/category.entity';
import { ImportService } from './import.service';

describe('ImportService', () => {
  const csv = [
    'assetTag,name,category,serialNumber,manufacturer,model,status,condition,purchaseDate,purchaseCost',
    'AST-IMP-1,Laptop A,Laptops,SN-1,Acme,ThinkPad,AVAILABLE,GOOD,2026-01-02,1200.50',
    ',Missing tag row,Laptops',
    'AST-IMP-2,Monitor B,Monitors',
  ].join('\n');

  let inserted: unknown[];
  let insertedEntity: unknown;
  const manager = {
    insert: (entity: unknown, rows: unknown[]) => {
      insertedEntity = entity;
      inserted = rows;
      return Promise.resolve({ identifiers: rows.map(() => ({})) });
    },
  };
  const dataSource = {
    transaction: (run: (m: unknown) => Promise<unknown>) =>
      run(manager),
  } as unknown as DataSource;

  const assetRepo = { find: jest.fn().mockResolvedValue([]) };
  const categoryRepo = {
    find: jest.fn().mockResolvedValue([
      { id: 'cat-1', name: 'Laptops' },
      { id: 'cat-2', name: 'Monitors' },
    ]),
  };

  const buildService = async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        ImportService,
        { provide: getRepositoryToken(Asset), useValue: assetRepo },
        { provide: getRepositoryToken(Category), useValue: categoryRepo },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();
    return moduleRef.get(ImportService);
  };

  beforeEach(() => {
    inserted = [];
    insertedEntity = undefined;
  });

  it('reports row-level errors from the shared validator', async () => {
    const service = await buildService();
    const result = await service.importAssets(csv, true);
    expect(result.dryRun).toBe(true);
    expect(result.total).toBe(3);
    expect(result.valid).toBe(2);
    expect(result.invalid).toBe(1);
    expect(result.errors).toEqual([
      { row: 3, message: 'assetTag: assetTag is required' },
    ]);
  });

  it('writes nothing on a dry run', async () => {
    const service = await buildService();
    const result = await service.importAssets(csv, true);
    expect(result.created).toBe(0);
    expect(inserted).toEqual([]);
  });

  it('inserts the valid rows in one transaction when not a dry run', async () => {
    const service = await buildService();
    const result = await service.importAssets(csv, false);
    expect(insertedEntity).toBe(Asset);
    expect(inserted).toHaveLength(2);
    expect(inserted[0]).toMatchObject({
      assetTag: 'AST-IMP-1',
      name: 'Laptop A',
      categoryId: 'cat-1',
      purchaseCost: 1200.5,
    });
    expect(inserted[1]).toMatchObject({
      assetTag: 'AST-IMP-2',
      name: 'Monitor B',
      categoryId: 'cat-2',
    });
    expect(result.created).toBe(2);
    expect(result.errors).toHaveLength(1);
  });

  it('leaves an unknown category empty instead of failing the row', async () => {
    const service = await buildService();
    const result = await service.importAssets(
      'assetTag,name,category\nAST-IMP-3,Laptop C,Nope',
      false,
    );
    expect(result.valid).toBe(1);
    expect(inserted[0]).toMatchObject({ categoryId: undefined });
  });

  it('exposes the template headers with assetTag instead of assetId', () => {
    const headers = new ImportService(
      assetRepo as never,
      categoryRepo as never,
      dataSource,
    ).getTemplateHeaders();
    expect(headers).toContain('assetTag');
    expect(headers).not.toContain('assetId');
  });
});
