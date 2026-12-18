import { ExpiryAlertsService } from './expiry-alerts.service';

describe('ExpiryAlertsService insurance expiry checks', () => {
  it('returns upcoming insurance expiries and skips null dates', async () => {
    const assetRepo = {
      find: jest.fn().mockResolvedValue([
        {
          id: 'asset-1',
          name: 'Laptop',
          insuranceExpiry: new Date('2026-01-20T00:00:00.000Z'),
          assignedToUserId: 'user-1',
        },
        {
          id: 'asset-2',
          name: 'Monitor',
          insuranceExpiry: null,
        },
      ]),
    };
    const service = new ExpiryAlertsService(assetRepo as never);

    await expect(
      service['checkInsuranceExpiries'](new Date('2026-01-01T00:00:00.000Z')),
    ).resolves.toEqual([
      {
        id: 'asset-1',
        name: 'Laptop',
        expiryDate: new Date('2026-01-20T00:00:00.000Z'),
        kind: 'INSURANCE',
        ownerUserId: 'user-1',
      },
    ]);
    expect(assetRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          insuranceExpiry: expect.anything(),
          deletedAt: expect.anything(),
        }),
      }),
    );
  });
});
