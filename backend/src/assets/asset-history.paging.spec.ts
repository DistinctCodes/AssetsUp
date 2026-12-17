import { AssetHistoryService } from './asset-history.service';

describe('AssetHistoryService paging', () => {
  it('asks the database for one page', async () => {
    const qb: Record<string, jest.Mock> = {};
    for (const m of [
      'leftJoinAndSelect',
      'where',
      'andWhere',
      'orderBy',
      'addOrderBy',
      'skip',
      'take',
    ]) {
      qb[m] = jest.fn(() => qb);
    }
    qb.getManyAndCount = jest.fn().mockResolvedValue([[], 45]);
    const service = new AssetHistoryService({
      createQueryBuilder: () => qb,
    } as never);

    const result = await service.findByAsset('a1', { search: 'moved' }, 3, 20);

    expect(qb.skip).toHaveBeenCalledWith(40);
    expect(qb.take).toHaveBeenCalledWith(20);
    expect(qb.andWhere.mock.calls[0][0]).toContain('ILIKE');
    expect(result.total).toBe(45);
  });
});
