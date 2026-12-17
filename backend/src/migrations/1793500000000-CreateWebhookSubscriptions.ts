import { MigrationInterface, QueryRunner } from 'typeorm';

/** Storage for outbound webhook subscriptions (#1903). */
export class CreateWebhookSubscriptions1793500000000
  implements MigrationInterface
{
  name = 'CreateWebhookSubscriptions1793500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "webhook_subscriptions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "url" character varying NOT NULL,
        "secret" character varying NOT NULL,
        "events" text NOT NULL DEFAULT '',
        "isActive" boolean NOT NULL DEFAULT true,
        "lastDeliveryAt" TIMESTAMP,
        "lastDeliveryStatus" integer,
        "lastDeliveryEvent" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS "IDX_webhook_subscriptions_url" ON "webhook_subscriptions" ("url")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP TABLE IF EXISTS "webhook_subscriptions"',
    );
  }
}
