import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MailProcessor } from './mail.processor';

/**
 * Central queue wiring. Registers Bull with Redis (from env) and the queues used
 * for background work so slow tasks (email, bulk import, webhooks) run off the
 * request path with retry/backoff.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        redis: {
          host: config.get<string>('REDIS_HOST') ?? 'localhost',
          port: Number(config.get<string>('REDIS_PORT') ?? 6379),
        },
      }),
      inject: [ConfigService],
    }),
    BullModule.registerQueue(
      {
        name: 'mail',
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
        },
      },
      { name: 'import' },
      // Outbound webhook deliveries (#1902): retried by Bull with backoff so
      // a restart between attempts no longer drops the retry.
      {
        name: 'webhooks',
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: true,
        },
      },
    ),
  ],
  providers: [MailProcessor],
  exports: [BullModule],
})
export class QueueModule {}
