import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Storage for developer API keys (#1904). Only `keyHash` is persisted, so the
 * raw key can never be read back from the database.
 */
export class CreateApiKeys1793400000000 implements MigrationInterface {
  name = 'CreateApiKeys1793400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "api_keys" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "name" character varying NOT NULL,
        "keyHash" character varying NOT NULL,
        "prefix" character varying,
        "scopes" text NOT NULL DEFAULT '',
        "expiresAt" TIMESTAMP,
        "revokedAt" TIMESTAMP,
        "lastUsedAt" TIMESTAMP,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS "IDX_api_keys_key_hash" ON "api_keys" ("keyHash")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "api_keys"');
  }
}
