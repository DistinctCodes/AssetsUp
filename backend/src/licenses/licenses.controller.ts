import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { Request } from 'express';
import { LicensesService } from './licenses.service';
import { CreateLicenseDto } from './dto/create-license.dto';
import { UpdateLicenseDto } from './dto/update-license.dto';
import { AssignSeatDto } from './dto/assign-seat.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';

@ApiTags('licenses')
@ApiBearerAuth('JWT-auth')
@Controller('licenses')
@UseGuards(JwtAuthGuard)
export class LicensesController {
  constructor(private readonly licensesService: LicensesService) {}

  @Get()
  @ApiOperation({ summary: 'List software licenses (redacts license keys)' })
  @ApiResponse({ status: 200, description: 'List of licenses' })
  findAll() {
    return this.licensesService.findAll();
  }

  @Post()
  @ApiOperation({ summary: 'Create a software license' })
  @ApiResponse({ status: 201, description: 'License created' })
  create(@Body() dto: CreateLicenseDto) {
    return this.licensesService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get license details' })
  @ApiResponse({ status: 200, description: 'License details' })
  @ApiResponse({ status: 404, description: 'License not found' })
  findOne(@Param('id') id: string) {
    return this.licensesService.findById(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a license' })
  update(@Param('id') id: string, @Body() dto: UpdateLicenseDto) {
    return this.licensesService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a license' })
  delete(@Param('id') id: string) {
    return this.licensesService.delete(id);
  }

  @Post(':id/reveal-key')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'MANAGER')
  @ApiOperation({
    summary:
      'Reveal the plaintext license key (explicit click-to-reveal action)',
  })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  revealKey(
    @Param('id') id: string,
    @GetUser('id') actorId: string,
    @GetUser('role') actorRole: string,
    @Req() req?: Request,
  ) {
    return this.licensesService.revealKey(id, {
      actorId,
      actorRole,
      ipAddress: req?.ip ?? null,
    });
  }

  @Get(':id/assignments')
  @ApiOperation({ summary: 'List active seat assignments for a license' })
  getAssignments(@Param('id') id: string) {
    return this.licensesService.getAssignments(id);
  }

  @Post(':id/assign')
  @ApiOperation({ summary: 'Assign a license seat to a user' })
  @ApiResponse({ status: 201, description: 'License seat assigned' })
  assign(@Param('id') id: string, @Body() dto: AssignSeatDto) {
    return this.licensesService.assign(id, dto);
  }

  @Post(':id/assignments/:assignmentId/unassign')
  @ApiOperation({ summary: 'Release a seat assignment' })
  unassign(
    @Param('id') id: string,
    @Param('assignmentId') assignmentId: string,
  ) {
    return this.licensesService.unassign(id, assignmentId);
  }
}
