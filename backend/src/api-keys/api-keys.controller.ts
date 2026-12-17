import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto } from './dto/create-api-key.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

/**
 * Developer-settings surface for programmatic API keys. ADMIN-only: keys grant
 * read access to the tenant's data surface, so issuing them is a privileged
 * action. The raw secret appears exactly once, in the create response.
 */
@ApiTags('developer')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('developer/api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @Get()
  @ApiOperation({ summary: 'List API keys (hashes and secrets are never listed)' })
  @ApiResponse({ status: 200, description: 'List of API keys' })
  list() {
    return this.apiKeys.list();
  }

  @Post()
  @ApiOperation({ summary: 'Create an API key; the raw secret is returned once' })
  @ApiResponse({ status: 201, description: 'API key created' })
  create(@Body() dto: CreateApiKeyDto) {
    return this.apiKeys.create(dto.name, dto.scopes ?? [], dto.expiresAt ?? null);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Revoke an API key' })
  @ApiResponse({ status: 200, description: 'API key revoked' })
  @ApiResponse({ status: 404, description: 'API key not found' })
  revoke(@Param('id') id: string) {
    return this.apiKeys.revoke(id);
  }
}
