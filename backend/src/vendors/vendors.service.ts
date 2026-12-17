import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Not, Repository } from 'typeorm';
import { Vendor } from './entities/vendor.entity';
import { Asset } from '../assets/entities/asset.entity';
import {
  PurchaseOrder,
  POStatus,
} from '../purchase-orders/entities/purchase-order.entity';
import {
  PaginationQueryDto,
  PaginatedResponse,
} from '../common/dto/pagination.dto';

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

  async create(dto: Partial<Vendor>) {
    const vendor = this.vendorRepo.create(dto);
    return this.vendorRepo.save(vendor);
  }

  async update(id: string, dto: Partial<Vendor>) {
    const vendor = await this.findById(id);
    Object.assign(vendor, dto);
    return this.vendorRepo.save(vendor);
  }

  async delete(id: string) {
    await this.findById(id);

    const openPo = await this.poRepo.findOne({
      where: {
        vendorId: id,
        status: Not(POStatus.RECEIVED),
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
