import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WebhooksService } from './webhooks.service';
import { WebhooksController } from './webhooks.controller';
import { WebhookDeliveryProcessor } from './webhook-delivery.processor';
import { WebhookEventsListener } from './webhook-events.listener';
import { WebhookSubscription } from './entities/webhook-subscription.entity';
import { WEBHOOK_QUEUE } from './webhook-queue';

@Module({
  imports: [
    TypeOrmModule.forFeature([WebhookSubscription]),
    // Retries/backoff live here so a failed POST is retried by BullMQ with
    // exponential backoff instead of an in-process sleep.
    BullModule.registerQueue({
      name: WEBHOOK_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
      },
    }),
  ],
  providers: [WebhooksService, WebhookDeliveryProcessor, WebhookEventsListener],
  controllers: [WebhooksController],
  exports: [WebhooksService],
})
export class WebhooksModule {}
