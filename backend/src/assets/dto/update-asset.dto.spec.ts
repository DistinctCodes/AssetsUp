import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { UpdateAssetDto } from './update-asset.dto';
import { AssetsService } from '../assets.service';

describe('PATCH /assets/:id', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const parse = (body: unknown) =>
    pipe.transform(body, { type: 'body', metatype: UpdateAssetDto });

  it('drops status, tags, department and assignee', async () => {
    const dto = await parse({
      name: 'Laptop',
      status: 'DISPOSED',
      assetTag: 'X',
      publicTag: 'Y',
      departmentId: 'd',
      assignedToUserId: 'u',
    });
    expect({ ...dto }).toEqual({ name: 'Laptop' });
  });

  it('does not change the status even when called directly', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({ id: 'a1', status: 'AVAILABLE' }),
      save: jest.fn((a) => Promise.resolve(a)),
    };
    const service = new AssetsService(
      repo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const saved = await service.update('a1', { status: 'DISPOSED' });

    expect(saved.status).toBe('AVAILABLE');
  });
});
