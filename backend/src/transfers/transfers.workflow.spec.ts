import 'reflect-metadata';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AssetTransfer } from './entities/asset-transfer.entity';

function setup(status = 'PENDING') {
  const transfer: any = {
    id: 't1',
    assetId: 'a1',
    status,
    requestedByUserId: 'requester',
    toDepartmentId: 'd2',
  };
  const asset: any = { id: 'a1', status: 'AVAILABLE', departmentId: 'd1' };
  const manager = {
    update: jest.fn(async (entity, where, changes) => {
      if (entity !== AssetTransfer || transfer.status !== where.status)
        return { affected: 0 };
      Object.assign(transfer, changes);
      return { affected: 1 };
    }),
    findOneBy: jest.fn(async () => asset),
    save: jest.fn(),
  };
  const repo = {
    // A copy, so both concurrent callers can read PENDING.
    findOne: jest.fn(async () => ({ ...transfer })),
    manager: { transaction: jest.fn((cb) => cb(manager)) },
  };
  const history = { record: jest.fn() };
  const audit = { logAction: jest.fn() };
  const service = new TransfersService(
    repo as never,
    {} as never,
    undefined,
    history as never,
    audit as never,
  );
  return { service, transfer, asset, history, audit };
}

describe('transfer workflow', () => {
  it.each(['approve', 'reject', 'complete'] as const)(
    '%s needs ADMIN or MANAGER',
    (name) => {
      const handler = TransfersController.prototype[name];
      expect(Reflect.getMetadata('__guards__', handler)).toContain(RolesGuard);
      expect(Reflect.getMetadata('roles', handler)).toEqual([
        'ADMIN',
        'MANAGER',
      ]);
    },
  );

  it('forbids approving your own request', async () => {
    const { service } = setup();
    await expect(service.approve('t1', 'requester')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('lets only one of two concurrent approvals win', async () => {
    const { service, history } = setup();

    const results = await Promise.allSettled([
      service.approve('t1', 'm1'),
      service.approve('t1', 'm2'),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(
      (results.find((r) => r.status === 'rejected') as PromiseRejectedResult)
        .reason,
    ).toBeInstanceOf(ConflictException);
    expect(history.record).toHaveBeenCalledTimes(1);
  });

  it('moves the asset in transit, then to the destination', async () => {
    const { service, asset, history, audit } = setup();

    await service.approve('t1', 'm1');
    expect(asset).toEqual(
      expect.objectContaining({ status: 'IN_TRANSIT', departmentId: 'd1' }),
    );

    await service.complete('t1', 'm1');
    expect(asset).toEqual(
      expect.objectContaining({ status: 'AVAILABLE', departmentId: 'd2' }),
    );
    expect(history.record).toHaveBeenCalledTimes(2);
    expect(audit.logAction).toHaveBeenCalledTimes(2);
  });

  it('lets only the requester or an admin cancel', async () => {
    const { service, transfer } = setup();

    await expect(
      service.cancel('t1', { id: 'other', role: 'MANAGER' }),
    ).rejects.toThrow(ForbiddenException);
    await service.cancel('t1', { id: 'requester', role: 'EMPLOYEE' });
    expect(transfer.status).toBe('CANCELLED');
  });
});
