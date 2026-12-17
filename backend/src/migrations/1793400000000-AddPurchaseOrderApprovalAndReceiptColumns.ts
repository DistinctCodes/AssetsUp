import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPurchaseOrderApprovalAndReceiptColumns1793400000000
  implements MigrationInterface
{
  name = 'AddPurchaseOrderApprovalAndReceiptColumns1793400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "approvedByUserId" character varying',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP',
    );
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'purchase_orders_status_enum') THEN
          ALTER TYPE "purchase_orders_status_enum" ADD VALUE IF NOT EXISTS 'PARTIALLY_RECEIVED';
        END IF;
      END $$;
    `);
    await queryRunner.query(
      'ALTER TABLE "purchase_order_line_items" ADD COLUMN IF NOT EXISTS "receivedQuantity" integer NOT NULL DEFAULT 0',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_order_line_items" ADD COLUMN IF NOT EXISTS "kind" character varying NOT NULL DEFAULT \'ASSET\'',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_order_line_items" ADD COLUMN IF NOT EXISTS "assetCategoryId" character varying',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_order_line_items" ADD COLUMN IF NOT EXISTS "inventoryItemId" character varying',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "purchase_order_line_items" DROP COLUMN IF EXISTS "inventoryItemId"',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_order_line_items" DROP COLUMN IF EXISTS "assetCategoryId"',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_order_line_items" DROP COLUMN IF EXISTS "kind"',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_order_line_items" DROP COLUMN IF EXISTS "receivedQuantity"',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_orders" DROP COLUMN IF EXISTS "approvedAt"',
    );
    await queryRunner.query(
      'ALTER TABLE "purchase_orders" DROP COLUMN IF EXISTS "approvedByUserId"',
    );
  }
}
