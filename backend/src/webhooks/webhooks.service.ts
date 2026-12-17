import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bull';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import { WebhookSubscription } from './entities/webhook-subscription.entity';
import { WEBHOOK_QUEUE } from './webhook-queue';
import { signWebhookDelivery, IBINOLA_WEBHOOK_SIGNATURE_HEADER } from './ibinola-webhook-delivery-signature.helper';

/** Shape the developer settings page renders for one subscription. */
export interface WebhookView {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  recentDeliveries: {
    timestamp: string;
    event: string;
    status: number;
  }[];
}

export interface WebhookDeliveryJob {
  subscriptionId: string;
  url: string;
  secret: string;
  event: string;
  payload: string;
}

/**
 * Outbound webhooks: delivers signed event payloads to subscriber URLs with
 * retries through BullMQ (#1902, #1903).
 *
 * Each delivery is signed with the subscription secret over
 * `"<unix-seconds>.<payload>"` (HMAC-SHA256) and sent with the timestamp header
 * next to the signature header, so receivers can reject replays outside the
 * tolerance window instead of trusting a bare HMAC forever. Retries are queue
 * jobs, not in-process sleeps: a restart between attempts no longer loses them.
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    @InjectRepository(WebhookSubscription)
    private readonly subscriptionRepo: Repository<WebhookSubscription>,
    @InjectQueue(WEBHOOK_QUEUE)
    private readonly deliveryQueue: Queue<WebhookDeliveryJob>,
  ) {}

  /**
   * The single signing implementation used for every outbound delivery: the
   * prefixed `sha256=` digest of `"<timestamp>.<payload>"`, exactly what
   * `verifyWebhookDelivery` checks on the receiving side.
   */
  sign(secret: string, payload: string): string {
    return signWebhookDelivery(payload, secret)[
      IBINOLA_WEBHOOK_SIGNATURE_HEADER
    ];
  }

  /** Deliver an event to every subscription registered for it (queued). */
  async dispatch(event: string, data: unknown): Promise<number> {
    const payload = JSON.stringify({ event, data, timestamp: Date.now() });
    const subscriptions = await this.subscriptionRepo.find();
    const targets = subscriptions.filter(
      (sub) => sub.isActive && sub.events.includes(event),
    );
    for (const sub of targets) {
      await this.deliveryQueue.add('deliver', {
        subscriptionId: sub.id,
        url: sub.url,
        secret: sub.secret,
        event,
        payload,
      });
    }
    return targets.length;
  }

  /**
   * Perform one signed HTTP POST. Used by the queue processor (with Bull's
   * retry/backoff) and by the operator "test" action, which reports the
   * receiver's status synchronously.
   */
  async deliver(url: string, secret: string, payload: string): Promise<number> {
    const headers = signWebhookDelivery(payload, secret);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-AssetsUp-Signature': headers['X-AssetsUp-Signature'],
        'X-AssetsUp-Timestamp': headers['X-AssetsUp-Timestamp'],
      },
      body: payload,
    });
    if (!res.ok) throw new Error(`Webhook delivery failed with HTTP ${res.status}`);
    return res.status;
  }

  /** Store the outcome of the latest attempt so the settings list can show it. */
  async recordDelivery(
    subscriptionId: string,
    event: string,
    status: number,
  ): Promise<void> {
    const sub = await this.subscriptionRepo.findOne({
      where: { id: subscriptionId },
    });
    if (!sub) return;
    sub.lastDeliveryAt = new Date();
    sub.lastDeliveryStatus = status;
    sub.lastDeliveryEvent = event;
    await this.subscriptionRepo.save(sub);
  }

  async list(): Promise<WebhookView[]> {
    const subs = await this.subscriptionRepo.find({
      order: { createdAt: 'DESC' },
    });
    return subs.map((sub) => this.toView(sub));
  }

  /** Create a subscription; the signing secret is returned exactly once. */
  async create(
    url: string,
    events: string[],
  ): Promise<WebhookView & { signingSecret: string }> {
    const secret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    const saved = await this.subscriptionRepo.save(
      this.subscriptionRepo.create({ url, secret, events, isActive: true }),
    );
    return { ...this.toView(saved), signingSecret: secret };
  }

  async remove(id: string): Promise<void> {
    const sub = await this.subscriptionRepo.findOne({ where: { id } });
    if (!sub) throw new NotFoundException(`Webhook ${id} not found`);
    await this.subscriptionRepo.remove(sub);
  }

  /** Replace the signing secret; deliveries after this point use the new one. */
  async rotateSecret(id: string): Promise<{ signingSecret: string }> {
    const sub = await this.mustFind(id);
    sub.secret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    await this.subscriptionRepo.save(sub);
    return { signingSecret: sub.secret };
  }

  /** Operator smoke test: deliver a signed ping now and report the status. */
  async test(id: string): Promise<{ status: number }> {
    const sub = await this.mustFind(id);
    const payload = JSON.stringify({
      event: 'webhook.test',
      data: { subscriptionId: sub.id },
      timestamp: Date.now(),
    });
    const status = await this.deliver(sub.url, sub.secret, payload);
    await this.recordDelivery(sub.id, 'webhook.test', status);
    return { status };
  }

  private async mustFind(id: string): Promise<WebhookSubscription> {
    const sub = await this.subscriptionRepo.findOne({ where: { id } });
    if (!sub) throw new NotFoundException(`Webhook ${id} not found`);
    return sub;
  }

  private toView(sub: WebhookSubscription): WebhookView {
    const deliveries = sub.lastDeliveryAt
      ? [
          {
            timestamp: sub.lastDeliveryAt.toISOString(),
            event: sub.lastDeliveryEvent ?? 'unknown',
            status: sub.lastDeliveryStatus ?? 0,
          },
        ]
      : [];
    return {
      id: sub.id,
      url: sub.url,
      events: sub.events ?? [],
      isActive: sub.isActive,
      recentDeliveries: deliveries,
    };
  }
}
