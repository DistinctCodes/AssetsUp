import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bull';
import { Repository } from 'typeorm';
import { WebhookSubscription } from './entities/webhook-subscription.entity';
import { WebhooksService } from './webhooks.service';
import { WEBHOOK_QUEUE } from './webhook-queue';
import {
  IBINOLA_WEBHOOK_SIGNATURE_HEADER,
  signWebhookDelivery,
  verifyWebhookDelivery,
} from './ibinola-webhook-delivery-signature.helper';

describe('WebhooksService', () => {
  let service: WebhooksService;
  const repo = {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn((entity) => entity),
    save: jest.fn(async (entity) => entity),
    remove: jest.fn(),
  } as unknown as Repository<WebhookSubscription>;
  const queue = { add: jest.fn() };

  const subscription = (
    id: string,
    overrides: Partial<WebhookSubscription> = {},
  ): WebhookSubscription =>
    ({
      id,
      url: `https://example.test/${id}`,
      secret: 'whsec_test',
      events: ['asset.created'],
      isActive: true,
      lastDeliveryAt: null,
      lastDeliveryStatus: null,
      lastDeliveryEvent: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    }) as WebhookSubscription;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        WebhooksService,
        { provide: getRepositoryToken(WebhookSubscription), useValue: repo },
        { provide: getQueueToken(WEBHOOK_QUEUE), useValue: queue },
      ],
    }).compile();
    service = moduleRef.get(WebhooksService);
  });

  beforeEach(() => {
    jest.resetAllMocks();
    (repo.create as jest.Mock).mockImplementation((entity) => entity);
    (repo.save as jest.Mock).mockImplementation(async (entity) => entity);
  });

  it('signs deliveries with the timestamped sha256 helper', () => {
    const payload = JSON.stringify({ event: 'asset.created', data: {} });
    const signature = service.sign('whsec_test', payload);
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);
    // The same secret must reproduce the helper's digest, so there is exactly
    // one signing implementation in the codebase.
    const headers = signWebhookDelivery(payload, 'whsec_test');
    expect(signature).toBe(headers[IBINOLA_WEBHOOK_SIGNATURE_HEADER]);
  });

  it('produces signatures a receiver verifies with the timestamp header', () => {
    const payload = JSON.stringify({ event: 'asset.created', data: {} });
    const headers = signWebhookDelivery(payload, 'whsec_test');
    expect(
      verifyWebhookDelivery(
        payload,
        headers[IBINOLA_WEBHOOK_SIGNATURE_HEADER],
        headers['X-AssetsUp-Timestamp'],
        'whsec_test',
      ),
    ).toBe(true);
  });

  it('dispatches only to active subscriptions for that event', async () => {
    (repo.find as jest.Mock).mockResolvedValue([
      subscription('1'),
      subscription('2', { events: ['transfer.approved'] }),
      subscription('3', { isActive: false }),
    ]);
    const delivered = await service.dispatch('asset.created', { id: 'a1' });
    expect(delivered).toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
    const [name, job] = (queue.add as jest.Mock).mock.calls[0];
    expect(name).toBe('deliver');
    expect(job.url).toBe('https://example.test/1');
    expect(job.event).toBe('asset.created');
    expect(job.payload).toContain('"asset.created"');
  });

  it('creates a subscription and returns the secret exactly once', async () => {
    const created = await service.create('https://example.test/hook', [
      'asset.created',
    ]);
    expect(created.url).toBe('https://example.test/hook');
    expect(created.events).toEqual(['asset.created']);
    expect(created.signingSecret).toMatch(/^whsec_[0-9a-f]{48}$/);
    expect(created.recentDeliveries).toEqual([]);
    expect(Object.keys(created)).not.toContain('secret');
  });
  it('never lists signing secrets', async () => {
    (repo.find as jest.Mock).mockResolvedValue([subscription('1')]);
    const [view] = await service.list();
    expect(view.id).toBe('1');
    expect(Object.keys(view)).not.toContain('secret');
  });

  it('rotates the signing secret and returns the new one once', async () => {
    (repo.findOne as jest.Mock).mockResolvedValue(
      subscription('1', { secret: 'whsec_old' }),
    );
    const rotated = await service.rotateSecret('1');
    expect(rotated.signingSecret).toMatch(/^whsec_/);
    expect(rotated.signingSecret).not.toBe('whsec_old');
    expect(savedSecret(repo)).toMatch(/^whsec_/);
  });

  it('deletes subscriptions and reports unknown ids', async () => {
    (repo.findOne as jest.Mock).mockResolvedValue(subscription('1'));
    await expect(service.remove('1')).resolves.toBeUndefined();
    (repo.findOne as jest.Mock).mockResolvedValue(null);
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
    await expect(service.rotateSecret('missing')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('records the latest delivery outcome for the settings list', async () => {
    (repo.findOne as jest.Mock).mockResolvedValue(subscription('1'));
    await service.recordDelivery('1', 'asset.created', 200);
    const saved = savedSubscription(repo);
    expect(saved.lastDeliveryStatus).toBe(200);
    expect(saved.lastDeliveryEvent).toBe('asset.created');
  });
});

function savedSecret(repo: { save: jest.Mock }): string {
  return (repo.save as jest.Mock).mock.calls.at(-1)[0].secret;
}

function savedSubscription(repo: { save: jest.Mock }): WebhookSubscription {
  return (repo.save as jest.Mock).mock.calls.at(-1)[0];
}
