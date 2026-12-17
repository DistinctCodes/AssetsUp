import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReservationOverlapExclusionConstraint1793400000002
  implements MigrationInterface
{
  name = 'AddReservationOverlapExclusionConstraint1793400000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
    await queryRunner.query(`
      ALTER TABLE "reservations"
      ALTER COLUMN "startsAt" TYPE timestamptz USING "startsAt" AT TIME ZONE 'UTC',
      ALTER COLUMN "endsAt" TYPE timestamptz USING "endsAt" AT TIME ZONE 'UTC'
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'reservations_no_overlap'
        ) THEN
          ALTER TABLE "reservations"
          ADD CONSTRAINT "reservations_no_overlap"
          EXCLUDE USING gist (
            "assetId" WITH =,
            tstzrange("startsAt", "endsAt") WITH &&
          )
          WHERE (status IN ('PENDING', 'CONFIRMED'));
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "reservations" DROP CONSTRAINT IF EXISTS "reservations_no_overlap"',
    );
  }
}
