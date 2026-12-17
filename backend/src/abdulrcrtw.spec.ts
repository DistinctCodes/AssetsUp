import { MaintenanceService } from './maintenance/maintenance.service';
import { TransfersService } from './transfers/transfers.service';

describe('abdulrcrtw Modules (BE-92, BE-91, BE-90, BE-89)', () => {
  it('MaintenanceService creates maintenance records', async () => {
    const mockRepo = {
      create: jest.fn().mockImplementation((dto) => dto),
      save: jest
        .fn()
        .mockImplementation((dto) => Promise.resolve({ id: 'm-1', ...dto })),
    };
    const assetsService = {
      findById: jest.fn().mockResolvedValue({ id: 'ast-1', status: 'AVAILABLE' }),
    };
    const service = new MaintenanceService(mockRepo as any, assetsService as any);
    const rec = await service.create({
      assetId: 'ast-1',
      title: 'Screen repair',
      cost: 15000,
      scheduledDate: '2026-01-01',
    });
    expect(rec.cost).toBe(15000);
  });

  it('TransfersService manages approval workflow', async () => {
    const tr = { id: 'tr-1', status: 'PENDING' };
    const mockRepo = {
      findOne: jest.fn().mockResolvedValue(tr),
      create: jest.fn().mockImplementation((dto) => dto),
      save: jest.fn().mockImplementation((dto) => Promise.resolve(dto)),
    };
    const service = new TransfersService(mockRepo as any);
    const approved = await service.approve('tr-1', 'manager-1');
    expect(approved.status).toBe('APPROVED');
    expect(approved.approvedByUserId).toBe('manager-1');
  });
});
