import { OnEvent } from '@nestjs/event-emitter';
import { Injectable, Logger } from '@nestjs/common';
import { WebhooksService } from './webhooks.service';

/**
 * Bridges domain events to outbound webhooks (#1902). Every event published by
 * a feature module after its transaction commits is dispatched to the
 * subscriptions that selected it; nothing else in the codebase needs to know
 * webhooks exist.
 */
@Injectable()
export class WebhookEventsListener {
  private readonly logger = new Logger(WebhookEventsListener.name);

  constructor(private readonly webhooks: WebhooksService) {}

  // One handler, many event names: the payload is forwarded verbatim.
  @OnEvent('asset.created')
  @OnEvent('asset.status_changed')
  @OnEvent('asset.transferred')
  @OnEvent('transfer.requested')
  @OnEvent('transfer.approved')
  @OnEvent('transfer.rejected')
  @OnEvent('reservation.confirmed')
  @OnEvent('reservation.cancelled')
  @OnEvent('maintenance.due')
  @OnEvent('license.seat_assigned')
  async onDomainEvent(event: string, data: unknown): Promise<void> {
    try {
      const delivered = await this.webhooks.dispatch(event, data);
      if (delivered > 0) {
        this.logger.log(`Dispatched ${event} to ${delivered} webhook(s)`);
      }
    } catch (err) {
      // A webhook outage must never break the feature that emitted the event.
      this.logger.error(
        `Failed to queue webhook dispatch for ${event}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
