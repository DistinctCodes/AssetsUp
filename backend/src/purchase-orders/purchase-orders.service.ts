import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, ILike, Repository } from 'typeorm';
import {
  PurchaseOrder,
  PurchaseOrderLineItem,
  POStatus,
} from './entities/purchase-order.entity';
import { Asset } from '../assets/entities/asset.entity';
import { InventoryItem } from '../inventory/entities/inventory-item.entity';
import { InventoryMovement } from '../inventory/entities/inventory-movement.entity';
import { PaginationQueryDto, PaginatedResponse } from '../common/dto/pagination.dto';
import { ReceivePurchaseOrderDto } from './dto/receive-purchase-order.dto';
import { buildPurchaseOrderApprovalFields } from './abdulrcrtw-po-approval-record.helper';
import { canApprovePurchaseOrder } from './abdulrcrtw-po-approval-role.helper';
import { sumMinorUnits } from './abdulrcrtw-po-transactional-save.helper';
import { planPurchaseOrderReceipt } from './abdulrcrtw-po-receipt.helper';
import {
  PrismnPoAction,
  validatePurchaseOrderAction,
} from './prismn-purchase-order-transition.helper';

@Injectable()
export class PurchaseOrdersService {
  constructor(
    @InjectRepository(PurchaseOrder)
    private readonly poRepo: Repository<PurchaseOrder>,
    @InjectRepository(PurchaseOrderLineItem)
    private readonly lineItemRepo: Repository<PurchaseOrderLineItem>,
    @Optional()
    private readonly dataSource?: DataSource,
    @Optional()
    @InjectRepository(Asset)
    private readonly assetRepo?: Repository<Asset>,
    @Optional()
    @InjectRepository(InventoryItem)
    private readonly inventoryItemRepo?: Repository<InventoryItem>,
    @Optional()
    @InjectRepository(InventoryMovement)
    private readonly inventoryMovementRepo?: Repository<InventoryMovement>,
  ) {}

  private runInTransaction<T>(
    fn: (repos: {
      poRepo: Repository<PurchaseOrder>;
      lineItemRepo: Repository<PurchaseOrderLineItem>;
      assetRepo?: Repository<Asset>;
      inventoryItemRepo?: Repository<InventoryItem>;
      inventoryMovementRepo?: Repository<InventoryMovement>;
    }) => Promise<T>,
  ): Promise<T> {
    if (this.dataSource) {
      return this.dataSource.transaction((manager: EntityManager) =>
        fn({
          poRepo: manager.getRepository(PurchaseOrder),
          lineItemRepo: manager.getRepository(PurchaseOrderLineItem),
          assetRepo: manager.getRepository(Asset),
          inventoryItemRepo: manager.getRepository(InventoryItem),
          inventoryMovementRepo: manager.getRepository(InventoryMovement),
        }),
      );
    }
    return fn({
      poRepo: this.poRepo,
      lineItemRepo: this.lineItemRepo,
      assetRepo: this.assetRepo,
      inventoryItemRepo: this.inventoryItemRepo,
      inventoryMovementRepo: this.inventoryMovementRepo,
    });
  }

  private assertAction(status: string, action: PrismnPoAction): void {
    try {
      validatePurchaseOrderAction(status, action);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Invalid purchase order transition',
      );
    }
  }

  async findAll(query: PaginationQueryDto): Promise<PaginatedResponse<PurchaseOrder>> {
    const { page = 1, limit = 20, search } = query;
    const where = search ? { poNumber: ILike(`%${search}%`) } : {};
    const [items, total] = await this.poRepo.findAndCount({
      where,
      relations: ['lineItems'],
      skip: (page - 1) * limit,
      take: limit,
      order: { createdAt: 'DESC' },
    });
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findById(id: string) {
    const po = await this.poRepo.findOne({
      where: { id },
      relations: ['lineItems'],
    });
    if (!po) throw new NotFoundException(`PO ${id} not found`);
    return po;
  }

  async create(dto: Partial<PurchaseOrder> & { lineItems?: Partial<PurchaseOrderLineItem>[] }) {
    const savedId = await this.runInTransaction(async ({ poRepo, lineItemRepo }) => {
      const count = await poRepo.count();
      const poNumber = dto.poNumber || `PO-${String(count + 1).padStart(5, '0')}`;
      const { lineItems, ...poData } = dto;
      const po = poRepo.create({ ...poData, poNumber, status: POStatus.DRAFT });
      const saved = await poRepo.save(po);

      if (lineItems && lineItems.length > 0) {
        const items = lineItems.map((item) =>
          lineItemRepo.create({ ...item, purchaseOrderId: saved.id }),
        );
        await lineItemRepo.save(items);
        saved.totalAmount = sumMinorUnits(
          items.map((item) => item.quantity * item.unitCost),
        );
        await poRepo.save(saved);
      }

      return saved.id;
    });

    return this.findById(savedId);
  }

  async update(
    id: string,
    dto: Partial<PurchaseOrder> & { lineItems?: Partial<PurchaseOrderLineItem>[] },
  ) {
    await this.runInTransaction(async ({ poRepo, lineItemRepo }) => {
      const po = await poRepo.findOne({ where: { id }, relations: ['lineItems'] });
      if (!po) throw new NotFoundException(`PO ${id} not found`);
      if (po.status !== POStatus.DRAFT) {
        throw new BadRequestException('Only draft purchase orders can be edited');
      }

      const { lineItems, ...poData } = dto;
      Object.assign(po, poData);

      if (lineItems) {
        await lineItemRepo.delete({ purchaseOrderId: id });
        const items = lineItems.map((item) =>
          lineItemRepo.create({ ...item, purchaseOrderId: id }),
        );
        await lineItemRepo.save(items);
        po.totalAmount = sumMinorUnits(
          items.map((item) => item.quantity * item.unitCost),
        );
      }

      await poRepo.save(po);
    });

    return this.findById(id);
  }

  async submit(id: string) {
    const po = await this.findById(id);
    this.assertAction(po.status, 'submit');
    po.status = POStatus.SUBMITTED;
    return this.poRepo.save(po);
  }

  async approve(id: string, approverUserId: string, approverRole?: string) {
    const po = await this.findById(id);
    this.assertAction(po.status, 'approve');

    if (approverRole) {
      const decision = canApprovePurchaseOrder({
        creatorUserId: po.createdByUserId ?? '',
        approverUserId,
        approverRole,
      });
      if (!decision.allowed) {
        throw new ForbiddenException(decision.reason);
      }
    } else if (po.createdByUserId && po.createdByUserId === approverUserId) {
      throw new ForbiddenException('Creator cannot approve their own purchase order');
    }

    po.status = POStatus.APPROVED;
    if (po.createdByUserId) {
      const fields = buildPurchaseOrderApprovalFields({
        createdByUserId: po.createdByUserId,
        approverUserId,
      });
      po.approvedByUserId = fields.approvedByUserId;
      po.approvedAt = new Date(fields.approvedAt);
    } else {
      po.approvedByUserId = approverUserId;
      po.approvedAt = new Date();
    }
    return this.poRepo.save(po);
  }

  async receive(
    id: string,
    dto?: ReceivePurchaseOrderDto,
    receiverUserId?: string,
  ) {
    await this.runInTransaction(
      async ({ poRepo, lineItemRepo, assetRepo, inventoryItemRepo, inventoryMovementRepo }) => {
        const po = await poRepo.findOne({ where: { id }, relations: ['lineItems'] });
        if (!po) throw new NotFoundException(`PO ${id} not found`);
        this.assertAction(po.status, 'receive');

        const lineItems = po.lineItems ?? [];
        const requestedItems =
          dto?.items && dto.items.length > 0
            ? dto.items
            : lineItems.map((li) => ({
                lineItemId: li.id,
                receivedQuantity: Math.max(0, li.quantity - (li.receivedQuantity ?? 0)),
              }));

        let plan;
        try {
          plan = planPurchaseOrderReceipt({
            purchaseOrderId: po.id,
            vendorId: po.vendorId,
            lineItems: lineItems.map((li) => ({
              id: li.id,
              description: li.description,
              quantity: li.quantity,
              receivedQuantity: li.receivedQuantity ?? 0,
              unitCostMinor: li.unitCost,
              kind: li.kind ?? 'ASSET',
              assetCategoryId: li.assetCategoryId ?? null,
              inventoryItemId: li.inventoryItemId ?? null,
            })),
            receipt: { lineItems: requestedItems },
          });
        } catch (err) {
          throw new BadRequestException(
            err instanceof Error ? err.message : 'Invalid receipt payload',
          );
        }

        for (const update of plan.lineUpdates) {
          const item = lineItems.find((li) => li.id === update.lineItemId);
          if (item) {
            item.receivedQuantity = update.receivedQuantity;
            await lineItemRepo.save(item);
          }
        }

        if (assetRepo) {
          for (const plannedAsset of plan.assetsToCreate) {
            for (let i = 0; i < plannedAsset.quantity; i += 1) {
              const assetTag = `AST-${po.poNumber}-${plannedAsset.lineItemId.slice(0, 6)}-${Date.now()}-${i + 1}`;
              const asset = assetRepo.create({
                assetTag,
                name: plannedAsset.description,
                purchaseCost: plannedAsset.unitCostMinor,
                currency: po.currency,
                categoryId: plannedAsset.assetCategoryId ?? undefined,
                supplierId: plannedAsset.vendorId ?? undefined,
                purchaseDate: new Date(),
                status: 'AVAILABLE',
              });
              await assetRepo.save(asset);
            }
          }
        }

        if (inventoryMovementRepo) {
          for (const movement of plan.stockMovements) {
            const record = inventoryMovementRepo.create({
              itemId: movement.inventoryItemId,
              type: movement.type,
              quantity: movement.quantity,
              reason: movement.reference,
              actorUserId: receiverUserId || po.approvedByUserId || po.createdByUserId || 'system',
            });
            await inventoryMovementRepo.save(record);

            if (inventoryItemRepo) {
              await inventoryItemRepo.increment(
                { id: movement.inventoryItemId },
                'quantityOnHand',
                movement.quantity,
              );
            }
          }
        }

        po.status = plan.status as POStatus;
        await poRepo.save(po);
      },
    );

    return this.findById(id);
  }

  async cancel(id: string) {
    const po = await this.findById(id);
    this.assertAction(po.status, 'cancel');
    po.status = POStatus.CANCELLED;
    return this.poRepo.save(po);
  }
}
