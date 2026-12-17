import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { WEBHOOK_QUEUE } from './webhook-queue';
import { WebhookDeliveryJob, WebhooksService } from './webhooks.service';

/**
 * Performs the HTTP POST for a queued webhook delivery (#1902). Retries and
 * backoff belong to BullMQ (attempts/backoff configured where the queue is
 * registered), so a server restart between attempts no longer drops the retry,
 * which the previous `setTimeout` loop could not guarantee.
 */
@Processor(WEBHOOK_QUEUE)
export class WebhookDeliveryProcessor {
  private readonly logger = new Logger(WebhookDeliveryProcessor.name);

  constructor(private readonly webhooks: WebhooksService) {}

  @Process('deliver')
  async handleDeliver(job: Job<WebhookDeliveryJob>): Promise<void> {
    const status = await this.webhooks.deliver(
      job.data.url,
      job.data.secret,
      job.data.payload,
    );
    await this.webhooks.recordDelivery(
      job.data.subscriptionId,
      job.data.event,
      status,
    );
  }

  @OnQueueFailed()
  onFailed(job: Job<WebhookDeliveryJob>, err: Error): void {
    this.logger.error(
      `Webhook job ${job.id} for ${job.data.url} failed ` +
        `(attempt ${job.attemptsMade}/${job.opts.attempts}): ${err.message}`,
    );
  }
}
