import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Req,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { TransfersService } from './transfers.service';
import { User } from '../users/entities/user.entity';
import { CreateTransferDto } from './dto/create-transfer.dto';
import { ListTransfersQueryDto } from './dto/list-transfers-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@ApiTags('transfers')
@ApiBearerAuth('JWT-auth')
@Controller('transfers')
@UseGuards(JwtAuthGuard)
export class TransfersController {
  constructor(private readonly transfersService: TransfersService) {}

  @Get()
  @ApiOperation({ summary: 'List all asset transfers' })
  @ApiResponse({ status: 200, description: 'Paginated list of transfers' })
  findAll(@Query() query: ListTransfersQueryDto, @Req() req: any) {
    // `requestedByUserId=me` means "the caller's own requests".
    const callerId = req.user?.id;
    const resolved =
      query.requestedByUserId === 'me'
        ? { ...query, requestedByUserId: callerId }
        : query;
    return this.transfersService.findAll(resolved);
  }

  @Post()
  @ApiOperation({ summary: 'Request an asset transfer' })
  @ApiResponse({ status: 201, description: 'Transfer request created' })
  create(@Body() dto: CreateTransferDto) {
    return this.transfersService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get transfer request details' })
  @ApiResponse({ status: 200, description: 'Transfer details' })
  @ApiResponse({ status: 404, description: 'Transfer not found' })
  findOne(@Param('id') id: string) {
    return this.transfersService.findById(id);
  }

  @Post(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Approve an asset transfer' })
  @ApiResponse({ status: 200, description: 'Transfer approved' })
  approve(@Param('id') id: string, @GetUser('id') approverId: string) {
    return this.transfersService.approve(id, approverId);
  }

  @Post(':id/reject')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Reject an asset transfer' })
  @ApiResponse({ status: 200, description: 'Transfer rejected' })
  reject(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @GetUser('id') actorId: string,
  ) {
    return this.transfersService.reject(
      id,
      reason || 'Rejected by manager',
      actorId,
    );
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a pending asset transfer' })
  @ApiResponse({ status: 200, description: 'Transfer cancelled' })
  cancel(@Param('id') id: string, @GetUser() user: User) {
    return this.transfersService.cancel(id, user);
  }

  @Post(':id/complete')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Mark an approved transfer as completed' })
  @ApiResponse({ status: 200, description: 'Transfer completed' })
  complete(@Param('id') id: string, @GetUser('id') actorId: string) {
    return this.transfersService.complete(id, actorId);
  }
}
