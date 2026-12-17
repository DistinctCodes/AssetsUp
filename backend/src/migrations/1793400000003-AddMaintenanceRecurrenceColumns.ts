import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMaintenanceRecurrenceColumns1793400000003
  implements MigrationInterface
{
  name = 'AddMaintenanceRecurrenceColumns1793400000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "maintenance_records" ADD COLUMN IF NOT EXISTS "recurrence" jsonb',
    );
    await queryRunner.query(
      'ALTER TABLE "maintenance_records" ADD COLUMN IF NOT EXISTS "parentRecordId" character varying',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS "UQ_maintenance_parent_record_id" ON "maintenance_records" ("parentRecordId") WHERE "parentRecordId" IS NOT NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS "UQ_maintenance_parent_record_id"',
    );
    await queryRunner.query(
      'ALTER TABLE "maintenance_records" DROP COLUMN IF EXISTS "parentRecordId"',
    );
    await queryRunner.query(
      'ALTER TABLE "maintenance_records" DROP COLUMN IF EXISTS "recurrence"',
    );
  }
}
