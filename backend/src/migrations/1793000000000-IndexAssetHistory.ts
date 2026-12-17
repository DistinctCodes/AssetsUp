import { MigrationInterface, QueryRunner } from 'typeorm';

export class IndexAssetHistory1793000000000 implements MigrationInterface {
  name = 'IndexAssetHistory1793000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The table baseline is not in migrations yet.
    if (!(await queryRunner.hasTable('asset_history_events'))) return;
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS "IDX_asset_history_asset_created" ON "asset_history_events" ("assetId", "createdAt")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS "IDX_asset_history_asset_created"',
    );
  }
}
