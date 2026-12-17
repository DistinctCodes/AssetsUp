import { MaintenanceService } from './maintenance/maintenance.service';

describe('abdulrcrtw Modules (BE-92, BE-91, BE-90, BE-89)', () => {
  it('MaintenanceService creates maintenance records', async () => {
    const mockRepo = {
      create: jest.fn().mockImplementation((dto) => dto),
      save: jest
        .fn()
        .mockImplementation((dto) => Promise.resolve({ id: 'm-1', ...dto })),
    };
    const assetsService = {
      findById: jest
        .fn()
        .mockResolvedValue({ id: 'ast-1', status: 'AVAILABLE' }),
    };
    const service = new MaintenanceService(
      mockRepo as any,
      assetsService as any,
    );
    const rec = await service.create({
      assetId: 'ast-1',
      title: 'Screen repair',
      cost: 15000,
      scheduledDate: '2026-01-01',
    });
    expect(rec.cost).toBe(15000);
  });
});
