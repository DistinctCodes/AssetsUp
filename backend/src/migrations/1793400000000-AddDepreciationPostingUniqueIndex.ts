import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds a unique index on (assetId, periodStart) to the depreciation_postings
 * table so that a re-run of the monthly cron cannot duplicate a posting for
 * the same asset and period. See issues #1917 and #1918.
 */
export class AddDepreciationPostingUniqueIndex1793400000000
  implements MigrationInterface
{
  name = 'AddDepreciationPostingUniqueIndex1793400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Remove any duplicates that exist before adding the constraint, keeping
    // the oldest row for each (assetId, periodStart) pair.
    await queryRunner.query(`
      DELETE FROM depreciation_postings dp
      WHERE dp.id NOT IN (
        SELECT DISTINCT ON ("assetId", "periodStart") id
        FROM depreciation_postings
        ORDER BY "assetId", "periodStart", "createdAt" ASC
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_depreciation_postings_asset_period"
      ON "depreciation_postings" ("assetId", "periodStart")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_depreciation_postings_asset_period"
    `);
  }
}
