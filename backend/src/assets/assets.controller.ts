import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiResponse,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AssetsService } from './assets.service';
import { ListAssetsQueryDto } from './dto/list-assets-query.dto';
import { AssetLabelService } from './asset-label.service';
import { AssetQrQueryDto, AssetLabelQueryDto } from './dto/asset-qr-query.dto';
import { PublicAssetDto } from './dto/public-asset.dto';
import { AssetHistoryService } from './asset-history.service';
import { ReservationsService } from '../reservations/reservations.service';
import { AssetHistoryAction } from './entities/asset-history-event.entity';
import { BulkStatusDto } from './dto/bulk-status.dto';
import { BulkAssignDto } from './dto/bulk-assign.dto';
import { BulkDeleteDto } from './dto/bulk-delete.dto';
import { UpdateAssetStatusDto } from './dto/update-asset-status.dto';
import { TransferAssetDto } from './dto/transfer-asset.dto';
import { UpdateAssetDto } from './dto/update-asset.dto';
import { CreateAssetDto } from './dto/create-asset.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { User } from '../users/entities/user.entity';

@ApiTags('assets')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('assets')
export class AssetsController {
  constructor(
    private readonly assetsService: AssetsService,
    private readonly assetHistoryService: AssetHistoryService,
    private readonly reservationsService: ReservationsService,
    private readonly labelService: AssetLabelService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all assets (paginated, filterable)' })
  @ApiResponse({ status: 200, description: 'Paginated list of assets' })
  findAll(@Query() query: ListAssetsQueryDto, @GetUser('id') userId?: string) {
    // `assignedToId=me` means "the caller's assets".
    const resolved =
      query.assignedToId === 'me' ? { ...query, assignedToId: userId } : query;
    return this.assetsService.findAll(resolved);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Create an asset' })
  @ApiResponse({ status: 201, description: 'Asset created' })
  create(@Body() dto: CreateAssetDto) {
    return this.assetsService.create(dto);
  }

  /**
   * Public (no JWT) landing data for a scanned QR label. Declared before the
   * `:id` routes so `scan` is never captured as an asset id.
   */
  @Get('scan/:assetId')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Public asset info for a scanned QR code' })
  @ApiResponse({ status: 200, type: PublicAssetDto })
  @ApiResponse({ status: 404, description: 'Asset not found' })
  @ApiResponse({ status: 429, description: 'Too many requests' })
  scan(@Param('assetId') assetId: string) {
    return this.assetsService.findPublicByScan(assetId);
  }

  @Post(':id/public-tag')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Assign the optional public (checksummed) tag; idempotent',
  })
  @ApiResponse({ status: 201, description: 'The asset public tag' })
  @ApiResponse({ status: 404, description: 'Asset not found' })
  assignPublicTag(@Param('id') id: string) {
    return this.assetsService.assignPublicTag(id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get asset details' })
  @ApiResponse({ status: 200, description: 'Asset details' })
  @ApiResponse({ status: 404, description: 'Asset not found' })
  findOne(@Param('id') id: string) {
    return this.assetsService.findDetail(id);
  }

  @Get(':id/qr')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'QR code image (PNG or SVG) encoding the asset scan URL',
  })
  @ApiResponse({ status: 200, description: 'QR image' })
  @ApiResponse({ status: 404, description: 'Asset not found' })
  async qr(@Param('id') id: string, @Query() query: AssetQrQueryDto) {
    const img = await this.labelService.qr(id, query.format, query.size);
    return new StreamableFile(Buffer.from(img.body), { type: img.contentType });
  }

  @Get(':id/label')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Printable Code 128 barcode label (PNG) of the asset tag',
  })
  @ApiResponse({ status: 200, description: 'Barcode label image' })
  @ApiResponse({ status: 404, description: 'Asset not found' })
  async label(@Param('id') id: string, @Query() query: AssetLabelQueryDto) {
    const img = await this.labelService.label(id, query.scale);
    return new StreamableFile(Buffer.from(img.body), { type: img.contentType });
  }

  // Literal `bulk` routes must be declared before the `:id` routes below,
  // otherwise Express matches `bulk` as an id and these handlers never run.
  @Patch('bulk/status')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Bulk update asset status' })
  @ApiResponse({ status: 200, description: 'Bulk status update result' })
  bulkStatus(@Body() dto: BulkStatusDto, @GetUser() user: User) {
    return this.assetsService.bulkStatus(dto, user.id);
  }

  @Delete('bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Bulk soft delete assets (ADMIN only)' })
  @ApiResponse({ status: 200, description: 'Bulk delete result' })
  @ApiResponse({ status: 403, description: 'Forbidden — requires ADMIN role' })
  bulkDelete(@Body() dto: BulkDeleteDto, @GetUser() user: User) {
    return this.assetsService.bulkDelete(dto, user.id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Update an asset' })
  @ApiResponse({ status: 200, description: 'Asset updated' })
  async update(@Param('id') id: string, @Body() dto: UpdateAssetDto) {
    await this.assetsService.update(id, dto);
    return this.assetsService.findDetail(id);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Soft delete an asset' })
  @ApiResponse({ status: 200, description: 'Asset deleted' })
  delete(@Param('id') id: string) {
    return this.assetsService.delete(id);
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Get an asset history and audit trail' })
  getHistory(
    @Param('id') id: string,
    @Query('action') action?: AssetHistoryAction,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.assetHistoryService.findByAsset(
      id,
      {
        action,
        startDate,
        endDate,
        search,
      },
      page,
      limit,
    );
  }

  @Patch(':id/status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change an asset status, with an optional reason' })
  @ApiBadRequestResponse({
    description: 'Invalid status value or illegal transition',
  })
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateAssetStatusDto,
    @GetUser() user: User,
  ) {
    return this.assetsService.updateStatus(id, dto, user?.id);
  }

  @Post(':id/transfer')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Transfer an asset to another department and/or user',
    description:
      'Moves the asset immediately, so it is limited to ADMIN and MANAGER. Other users request a move through POST /transfers.',
  })
  @ApiBadRequestResponse({
    description: 'No transfer target given, or department/user does not exist',
  })
  transfer(
    @Param('id') id: string,
    @Body() dto: TransferAssetDto,
    @GetUser() user: User,
  ) {
    return this.assetsService.transfer(id, dto, user?.id);
  }

  @Patch('bulk/assign')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Bulk assign assets to user or department' })
  @ApiResponse({ status: 200, description: 'Bulk assignment result' })
  bulkAssign(@Body() dto: BulkAssignDto, @GetUser() user: User) {
    return this.assetsService.bulkAssign(dto, user.id);
  }

  @Get(':id/availability')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get asset availability (free/busy windows)' })
  @ApiResponse({ status: 200, description: 'Availability data' })
  getAvailability(
    @Param('id') id: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.reservationsService.getAvailability(id, from, to);
  }
}
