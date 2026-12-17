import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAssetNotesAndDocuments1793200000000 implements MigrationInterface {
  name = 'CreateAssetNotesAndDocuments1793200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "asset_notes" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "assetId" character varying NOT NULL,
        "authorUserId" character varying NOT NULL,
        "content" text NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "asset_documents" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
        "assetId" character varying NOT NULL,
        "title" character varying NOT NULL,
        "fileUrl" character varying NOT NULL,
        "fileType" character varying,
        "fileSizeBytes" integer NOT NULL DEFAULT 0,
        "uploadedByUserId" character varying NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "asset_documents"');
    await queryRunner.query('DROP TABLE IF EXISTS "asset_notes"');
  }
}
