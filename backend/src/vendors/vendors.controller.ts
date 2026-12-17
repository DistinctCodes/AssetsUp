import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Patch,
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
import { VendorsService } from './vendors.service';
import { CreateVendorDto } from './dto/create-vendor.dto';
import { UpdateVendorDto } from './dto/update-vendor.dto';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('vendors')
@ApiBearerAuth('JWT-auth')
@Controller('vendors')
@UseGuards(JwtAuthGuard)
export class VendorsController {
  constructor(private readonly vendorsService: VendorsService) {}

  @Get()
  @ApiOperation({ summary: 'List all vendors/suppliers' })
  @ApiResponse({ status: 200, description: 'Paginated list of vendors' })
  findAll(@Query() query: PaginationQueryDto) {
    return this.vendorsService.findAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a vendor' })
  @ApiResponse({ status: 201, description: 'Vendor created' })
  create(@Body() dto: CreateVendorDto) {
    return this.vendorsService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get vendor details' })
  @ApiResponse({ status: 200, description: 'Vendor details' })
  @ApiResponse({ status: 404, description: 'Vendor not found' })
  findOne(@Param('id') id: string) {
    return this.vendorsService.findById(id);
  }

  @Get(':id/assets')
  @ApiOperation({ summary: 'List assets supplied by a vendor (paginated)' })
  @ApiResponse({ status: 200, description: 'Paginated list of assets' })
  @ApiResponse({ status: 404, description: 'Vendor not found' })
  findAssets(@Param('id') id: string, @Query() query: PaginationQueryDto) {
    return this.vendorsService.findAssets(id, query);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a vendor' })
  @ApiResponse({ status: 200, description: 'Vendor updated' })
  update(@Param('id') id: string, @Body() dto: UpdateVendorDto) {
    return this.vendorsService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a vendor' })
  @ApiResponse({ status: 204, description: 'Vendor deleted' })
  @ApiResponse({ status: 400, description: 'Vendor has open purchase orders' })
  @ApiResponse({ status: 404, description: 'Vendor not found' })
  delete(@Param('id') id: string) {
    return this.vendorsService.delete(id);
  }
}
