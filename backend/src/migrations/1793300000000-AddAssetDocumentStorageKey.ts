import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAssetDocumentStorageKey1793300000000 implements MigrationInterface {
  name = 'AddAssetDocumentStorageKey1793300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "asset_documents" ADD COLUMN IF NOT EXISTS "storageKey" character varying',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "asset_documents" DROP COLUMN IF EXISTS "storageKey"',
    );
  }
}
