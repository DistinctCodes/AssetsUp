import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateInventoryMovements1793100000000 implements MigrationInterface {
  name = 'CreateInventoryMovements1793100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "inventory_movements" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "itemId" character varying NOT NULL,
        "type" character varying NOT NULL,
        "quantity" integer NOT NULL,
        "reason" character varying,
        "actorUserId" character varying NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS "IDX_inventory_movements_item" ON "inventory_movements" ("itemId")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "inventory_movements"');
  }
}
