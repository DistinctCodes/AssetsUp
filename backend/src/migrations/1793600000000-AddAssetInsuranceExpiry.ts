import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAssetInsuranceExpiry1793600000000 implements MigrationInterface {
  name = 'AddAssetInsuranceExpiry1793600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "assets" ADD COLUMN IF NOT EXISTS "insuranceExpiry" date',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "assets" DROP COLUMN IF EXISTS "insuranceExpiry"',
    );
  }
}
