import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { InventoryService } from './inventory.service';
import { RecordMovementDto } from './dto/record-movement.dto';

/** A manager whose transactions run one at a time, as the row lock makes them. */
function fakeRepo(stock: number) {
  const item = { id: 'i1', quantityOnHand: stock };
  const saved: any[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const manager = {
    findOne: jest.fn(async () => ({ ...item })),
    create: jest.fn((_entity, data) => ({ ...data })),
    save: jest.fn(async (row) => {
      if ('quantityOnHand' in row) item.quantityOnHand = row.quantityOnHand;
      else saved.push(row);
      return row;
    }),
    transaction: jest.fn((cb) => {
      const run = queue.then(() => cb(manager));
      queue = run.catch(() => undefined);
      return run;
    }),
  };
  return { repo: { manager } as never, manager, item, saved };
}

describe('inventory movements', () => {
  it('persists the movement under a write lock', async () => {
    const { repo, manager, saved } = fakeRepo(10);

    await new InventoryService(repo).recordMovement(
      'i1',
      'OUT',
      3,
      'used',
      'u1',
    );

    expect(saved).toEqual([
      expect.objectContaining({ type: 'OUT', quantity: 3, actorUserId: 'u1' }),
    ]);
    expect(manager.findOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
  });

  it('does not let two parallel OUTs drive stock negative', async () => {
    const { repo, item } = fakeRepo(5);
    const service = new InventoryService(repo);

    const results = await Promise.allSettled([
      service.recordMovement('i1', 'OUT', 4, undefined, 'u1'),
      service.recordMovement('i1', 'OUT', 4, undefined, 'u2'),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(item.quantityOnHand).toBe(1);
  });

  it.each([
    { type: 'OUT', quantity: -1 },
    { type: 'OUT', quantity: 1.5 },
    { type: 'OUT', quantity: '2' },
    { type: 'SIDEWAYS', quantity: 1 },
  ])('rejects %p', async (body) => {
    expect(
      (await validate(plainToInstance(RecordMovementDto, body))).length,
    ).toBeGreaterThan(0);
  });
});
