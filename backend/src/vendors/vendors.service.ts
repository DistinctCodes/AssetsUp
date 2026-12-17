import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, In, QueryFailedError, Repository } from 'typeorm';
import { Vendor } from './entities/vendor.entity';
import { Asset } from '../assets/entities/asset.entity';
import { PurchaseOrder } from '../purchase-orders/entities/purchase-order.entity';
import { PaginationQueryDto, PaginatedResponse } from '../common/dto/pagination.dto';
import { PRISMN_OPEN_PURCHASE_ORDER_STATUSES } from './prismn-vendor-delete-open-po.helper';
import { evaluateVendorDuplicate } from './prismn-vendor-duplicate-guard.helper';
import { duplicateMessage } from './vendor-duplicates';

@Injectable()
export class VendorsService {
  constructor(
    @InjectRepository(Vendor)
    private readonly vendorRepo: Repository<Vendor>,
    @InjectRepository(PurchaseOrder)
    private readonly poRepo: Repository<PurchaseOrder>,
    @InjectRepository(Asset)
    private readonly assetRepo: Repository<Asset>,
  ) {}

  async findAll(query: PaginationQueryDto): Promise<PaginatedResponse<Vendor>> {
    const { page = 1, limit = 20, search } = query;
    const where = search ? { name: ILike(`%${search}%`) } : {};
    const [items, total] = await this.vendorRepo.findAndCount({
      where,
      skip: (page - 1) * limit,
      take: limit,
      order: { createdAt: 'DESC' },
    });
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  /** Assets supplied by a vendor (`Asset.supplierId`), newest first. */
  async findAssets(
    id: string,
    query: PaginationQueryDto,
  ): Promise<PaginatedResponse<Asset>> {
    await this.findById(id);
    const { page = 1, limit = 20 } = query;
    const [items, total] = await this.assetRepo.findAndCount({
      where: { supplierId: id },
      skip: (page - 1) * limit,
      take: limit,
      order: { createdAt: 'DESC' },
    });
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findById(id: string) {
    const vendor = await this.vendorRepo.findOne({ where: { id } });
    if (!vendor) throw new NotFoundException(`Vendor ${id} not found`);
    return vendor;
  }

  private async assertNotDuplicate(
    candidate: Partial<Vendor> & { id?: string },
  ): Promise<void> {
    if (typeof this.vendorRepo.find !== 'function') return;
    const existing = await this.vendorRepo.find();
    const decision = evaluateVendorDuplicate(existing, {
      id: candidate.id,
      name: candidate.name ?? '',
      code: candidate.code ?? null,
      email: candidate.email ?? null,
      phone: candidate.phone ?? null,
      taxId: candidate.taxId ?? null,
    });
    if (decision.status === 'conflict') {
      throw new ConflictException(
        duplicateMessage(decision.result, existing) ||
          'A vendor with this name or tax ID already exists',
      );
    }
  }

  private async saveVendor(vendor: Vendor): Promise<Vendor> {
    try {
      return await this.vendorRepo.save(vendor);
    } catch (err) {
      if (
        err instanceof QueryFailedError &&
        (err as QueryFailedError & { driverError?: { code?: string } }).driverError?.code ===
          '23505'
      ) {
        throw new ConflictException(
          'A vendor with this name, code, or tax ID already exists',
        );
      }
      throw err;
    }
  }

  async create(dto: Partial<Vendor>) {
    await this.assertNotDuplicate(dto);
    const vendor = this.vendorRepo.create(dto);
    return this.saveVendor(vendor);
  }

  async update(id: string, dto: Partial<Vendor>) {
    const vendor = await this.findById(id);
    Object.assign(vendor, dto);
    await this.assertNotDuplicate(vendor);
    return this.saveVendor(vendor);
  }

  async delete(id: string) {
    await this.findById(id);

    const openPo = await this.poRepo.findOne({
      where: {
        vendorId: id,
        status: In([...PRISMN_OPEN_PURCHASE_ORDER_STATUSES]),
      },
    });

    if (openPo) {
      throw new BadRequestException(
        `Cannot delete vendor ${id}: it is referenced by open purchase order ${openPo.poNumber}`,
      );
    }

    await this.vendorRepo.delete(id);
  }
}