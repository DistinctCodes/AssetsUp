import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendorUniqueIndexesAndLicenseAuditAction1793400000001
  implements MigrationInterface
{
  name = 'AddVendorUniqueIndexesAndLicenseAuditAction1793400000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS "UQ_vendors_lower_name" ON "vendors" (LOWER("name"))',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS "UQ_vendors_lower_tax_id" ON "vendors" (LOWER("taxId")) WHERE "taxId" IS NOT NULL AND "taxId" <> \'\'',
    );
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'audit_logs_action_enum') THEN
          ALTER TYPE "audit_logs_action_enum" ADD VALUE IF NOT EXISTS 'LICENSE_KEY_REVEALED';
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS "UQ_vendors_lower_tax_id"',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS "UQ_vendors_lower_name"',
    );
  }
}
