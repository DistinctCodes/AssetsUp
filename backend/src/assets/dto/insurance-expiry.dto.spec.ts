import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { UpdateAssetDto } from './update-asset.dto';

describe('UpdateAssetDto insuranceExpiry', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });

  it('accepts a calendar date', async () => {
    await expect(
      pipe.transform(
        { insuranceExpiry: '2027-05-10' },
        { type: 'body', metatype: UpdateAssetDto },
      ),
    ).resolves.toMatchObject({ insuranceExpiry: '2027-05-10' });
  });

  it('rejects invalid date strings', async () => {
    await expect(
      pipe.transform(
        { insuranceExpiry: 'not-a-date' },
        { type: 'body', metatype: UpdateAssetDto },
      ),
    ).rejects.toThrow();
  });
});
