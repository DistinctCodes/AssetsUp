import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryMovement } from './entities/inventory-movement.entity';
import { PaginationQueryDto } from '../common/dto/pagination.dto';

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(InventoryItem)
    private readonly itemRepo: Repository<InventoryItem>,
  ) {}

  async findAll() {
    return this.itemRepo.find();
  }

  async findById(id: string) {
    const item = await this.itemRepo.findOne({ where: { id } });
    if (!item) throw new NotFoundException(`Inventory item ${id} not found`);
    return item;
  }

  async create(dto: Partial<InventoryItem>) {
    const item = this.itemRepo.create(dto);
    return this.itemRepo.save(item);
  }

  async recordMovement(
    itemId: string,
    type: 'IN' | 'OUT' | 'ADJUSTMENT',
    quantity: number,
    reason: string | undefined,
    userId: string,
  ) {
    // The row lock makes concurrent movements queue, so two OUTs cannot both
    // pass the stock check. The stock update and ledger row commit together.
    return this.itemRepo.manager.transaction(async (manager) => {
      const item = await manager.findOne(InventoryItem, {
        where: { id: itemId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!item)
        throw new NotFoundException(`Inventory item ${itemId} not found`);

      let newQty = item.quantityOnHand;
      if (type === 'IN') newQty += quantity;
      else if (type === 'OUT') newQty -= quantity;
      else newQty = quantity;

      if (newQty < 0) {
        throw new BadRequestException(
          'Movement would result in negative stock',
        );
      }

      item.quantityOnHand = newQty;
      await manager.save(item);
      const movement = await manager.save(
        manager.create(InventoryMovement, {
          itemId,
          type,
          quantity,
          reason,
          actorUserId: userId,
        }),
      );

      return { item, movement };
    });
  }

  async findMovements(itemId: string, query: PaginationQueryDto) {
    await this.findById(itemId);
    const { page = 1, limit = 20 } = query;
    const [items, total] = await this.itemRepo.manager.findAndCount(
      InventoryMovement,
      {
        where: { itemId },
        order: { createdAt: 'DESC', id: 'ASC' },
        skip: (page - 1) * limit,
        take: limit,
      },
    );
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }
}
