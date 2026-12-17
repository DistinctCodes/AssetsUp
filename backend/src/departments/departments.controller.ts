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
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { DepartmentsService } from './departments.service';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('departments')
@ApiBearerAuth('JWT-auth')
@Controller('departments')
@UseGuards(JwtAuthGuard)
export class DepartmentsController {
  constructor(private readonly deptService: DepartmentsService) {}

  @Get()
  @ApiOperation({ summary: 'List all departments' })
  @ApiResponse({ status: 200, description: 'Paginated list of departments' })
  findAll(@Query() query: PaginationQueryDto) {
    return this.deptService.findAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a department' })
  @ApiResponse({ status: 201, description: 'Department created' })
  create(@Body() dto: any) {
    return this.deptService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get department details' })
  @ApiResponse({ status: 200, description: 'Department details' })
  @ApiResponse({ status: 404, description: 'Department not found' })
  findOne(@Param('id') id: string) {
    return this.deptService.findById(id);
  }

  @Get(':id/assets')
  @ApiOperation({ summary: 'List assets in a department (paginated)' })
  @ApiResponse({ status: 200, description: 'Paginated list of assets' })
  @ApiResponse({ status: 404, description: 'Department not found' })
  findAssets(@Param('id') id: string, @Query() query: PaginationQueryDto) {
    return this.deptService.findAssets(id, query);
  }

  @Get(':id/users')
  @ApiOperation({ summary: 'List users in a department (paginated)' })
  @ApiResponse({ status: 200, description: 'Paginated list of users' })
  @ApiResponse({ status: 404, description: 'Department not found' })
  findUsers(@Param('id') id: string, @Query() query: PaginationQueryDto) {
    return this.deptService.findUsers(id, query);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a department' })
  @ApiResponse({ status: 200, description: 'Department updated' })
  update(@Param('id') id: string, @Body() dto: any) {
    return this.deptService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a department' })
  @ApiResponse({ status: 200, description: 'Department deleted' })
  delete(@Param('id') id: string) {
    return this.deptService.delete(id);
  }
}
