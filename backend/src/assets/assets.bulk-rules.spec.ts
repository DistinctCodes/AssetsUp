import { AssetsService } from './assets.service';
import { AssetLifecycleService } from './asset-lifecycle.service';

describe('bulk status and assignment rules', () => {
  const rows: Record<string, { id: string; status: string }> = {};
  const manager = {
    findOne: jest.fn(),
    save: jest.fn((a) => Promise.resolve(a)),
  };
  const history = { record: jest.fn() };
  const service = new AssetsService(
    {} as never,
    new AssetLifecycleService(),
    { logAction: jest.fn() } as never,
    history as never,
    { transaction: jest.fn((cb) => cb(manager)) } as never,
    { emit: jest.fn() } as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    rows.retired = { id: 'retired', status: 'RETIRED' };
    rows.free = { id: 'free', status: 'AVAILABLE' };
    manager.findOne.mockImplementation((_entity, { where }) =>
      Promise.resolve(where.id === 'nobody' ? null : (rows[where.id] ?? {})),
    );
  });

  it('allows RETIRED to DISPOSED and rejects AVAILABLE to DISPOSED', async () => {
    const result = await service.bulkStatus({
      ids: ['retired', 'free'],
      status: 'DISPOSED',
    } as never);

    expect(result.succeeded).toEqual(['retired']);
    expect(result.failed.map((f) => f.id)).toEqual(['free']);
  });

  it('normalises aliases', async () => {
    await service.bulkStatus({ ids: ['free'], status: 'MAINTENANCE' } as never);

    expect(rows.free.status).toBe('IN_MAINTENANCE');
  });

  it('rejects an unknown target before touching assets', async () => {
    await expect(
      service.bulkAssign({ ids: ['free'], userId: 'nobody' } as never),
    ).rejects.toThrow('User nobody not found');
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('assigns free assets and fails retired ones', async () => {
    const result = await service.bulkAssign({
      ids: ['free', 'retired'],
      userId: 'u9',
    } as never);

    expect(result.succeeded).toEqual(['free']);
    expect(result.failed.map((f) => f.id)).toEqual(['retired']);
    expect(rows.free.status).toBe('ASSIGNED');
    expect(history.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STATUS_CHANGED' }),
      manager,
    );
  });
});
