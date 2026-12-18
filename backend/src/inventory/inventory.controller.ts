import {
  Controller,
  Get,
  Post,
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
import { InventoryService } from './inventory.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { RecordMovementDto } from './dto/record-movement.dto';
import { CreateInventoryItemDto } from './dto/create-inventory-item.dto';

@ApiTags('inventory')
@ApiBearerAuth('JWT-auth')
@Controller('inventory')
@UseGuards(JwtAuthGuard)
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get()
  @ApiOperation({ summary: 'List all inventory items' })
  @ApiResponse({ status: 200, description: 'List of inventory items' })
  findAll() {
    return this.inventoryService.findAll();
  }

  @Post()
  @ApiOperation({ summary: 'Create an inventory item' })
  @ApiResponse({ status: 201, description: 'Inventory item created' })
  create(@Body() dto: CreateInventoryItemDto) {
    return this.inventoryService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get item details' })
  @ApiResponse({ status: 200, description: 'Item details' })
  @ApiResponse({ status: 404, description: 'Item not found' })
  findOne(@Param('id') id: string) {
    return this.inventoryService.findById(id);
  }

  @Get(':id/movements')
  @ApiOperation({ summary: 'List stock movements, newest first' })
  @ApiResponse({ status: 200, description: 'Paginated movements' })
  findMovements(@Param('id') id: string, @Query() query: PaginationQueryDto) {
    return this.inventoryService.findMovements(id, query);
  }

  @Post(':id/movements')
  @ApiOperation({ summary: 'Record stock movement' })
  @ApiResponse({ status: 201, description: 'Movement recorded' })
  recordMovement(
    @Param('id') id: string,
    @Body() body: RecordMovementDto,
    @GetUser('id') userId: string,
  ) {
    return this.inventoryService.recordMovement(
      id,
      body.type,
      body.quantity,
      body.reason,
      userId,
    );
  }
}
