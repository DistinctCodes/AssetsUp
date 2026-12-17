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
import { WebhooksService } from './webhooks.service';
import { CreateWebhookDto } from './dto/create-webhook.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

/**
 * Developer-settings surface for outbound webhook subscriptions (#1903).
 * ADMIN-only. The signing secret appears exactly once, in the create and
 * rotate-secret responses.
 */
@ApiTags('developer')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('developer/webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  @ApiOperation({ summary: 'List webhook subscriptions (secrets never listed)' })
  @ApiResponse({ status: 200, description: 'List of webhook subscriptions' })
  list() {
    return this.webhooks.list();
  }

  @Post()
  @ApiOperation({
    summary: 'Subscribe a URL; the signing secret is returned once',
  })
  @ApiResponse({ status: 201, description: 'Subscription created' })
  create(@Body() dto: CreateWebhookDto) {
    return this.webhooks.create(dto.url, dto.events);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a webhook subscription' })
  @ApiResponse({ status: 200, description: 'Subscription deleted' })
  @ApiResponse({ status: 404, description: 'Webhook not found' })
  async remove(@Param('id') id: string) {
    await this.webhooks.remove(id);
    return { deleted: true };
  }

  @Post(':id/test')
  @ApiOperation({ summary: 'Send a signed test delivery and report its status' })
  @ApiResponse({ status: 201, description: 'Test delivery attempted' })
  @ApiResponse({ status: 404, description: 'Webhook not found' })
  test(@Param('id') id: string) {
    return this.webhooks.test(id);
  }

  @Post(':id/rotate-secret')
  @ApiOperation({
    summary: 'Replace the signing secret; the new one is returned once',
  })
  @ApiResponse({ status: 201, description: 'Secret rotated' })
  @ApiResponse({ status: 404, description: 'Webhook not found' })
  rotateSecret(@Param('id') id: string) {
    return this.webhooks.rotateSecret(id);
  }
}
