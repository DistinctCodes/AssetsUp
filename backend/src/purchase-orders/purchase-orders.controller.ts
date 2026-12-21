import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { PurchaseOrdersService } from './purchase-orders.service';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto';
import { ReceivePurchaseOrderDto } from './dto/receive-purchase-order.dto';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@ApiTags('purchase-orders')
@ApiBearerAuth('JWT-auth')
@Controller('purchase-orders')
@UseGuards(JwtAuthGuard)
export class PurchaseOrdersController {
  constructor(private readonly poService: PurchaseOrdersService) {}

  @Get()
  @ApiOperation({ summary: 'List all purchase orders' })
  @ApiResponse({
    status: 200,
    description: 'Paginated list of purchase orders',
  })
  findAll(@Query() query: PaginationQueryDto) {
    return this.poService.findAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a purchase order' })
  @ApiResponse({ status: 201, description: 'Purchase order created' })
  create(@Body() dto: CreatePurchaseOrderDto, @GetUser('id') userId?: string) {
    return this.poService.create({
      ...dto,
      createdByUserId: userId,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get purchase order details' })
  @ApiResponse({ status: 200, description: 'Purchase order details' })
  @ApiResponse({ status: 404, description: 'Purchase order not found' })
  findOne(@Param('id') id: string) {
    return this.poService.findById(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a draft purchase order' })
  @ApiResponse({ status: 200, description: 'Purchase order updated' })
  update(@Param('id') id: string, @Body() dto: UpdatePurchaseOrderDto) {
    return this.poService.update(id, dto);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: 'Submit a draft purchase order for approval' })
  @ApiResponse({ status: 200, description: 'Purchase order submitted' })
  submit(@Param('id') id: string) {
    return this.poService.submit(id);
  }

  @Post(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Approve a submitted purchase order' })
  @ApiResponse({ status: 200, description: 'Purchase order approved' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  approve(
    @Param('id') id: string,
    @GetUser('id') approverId: string,
    @GetUser('role') approverRole: string,
  ) {
    return this.poService.approve(id, approverId, approverRole);
  }

  @Post(':id/receive')
  @ApiOperation({ summary: 'Receive purchase order line items' })
  @ApiResponse({ status: 200, description: 'Purchase order received' })
  receive(
    @Param('id') id: string,
    @Body() dto?: ReceivePurchaseOrderDto,
    @GetUser('id') receiverId?: string,
  ) {
    return this.poService.receive(id, dto, receiverId);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a draft or submitted purchase order' })
  @ApiResponse({ status: 200, description: 'Purchase order cancelled' })
  cancel(@Param('id') id: string) {
    return this.poService.cancel(id);
  }
}
