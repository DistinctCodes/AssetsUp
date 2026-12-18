import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Baseline schema that creates every table from scratch so that
 * `migration:run` succeeds on an empty database (#1908).
 *
 * This migration is a no-op when any of the tables it would create already
 * exist (e.g. a database that was created with `synchronize: true` before
 * migrations were introduced).
 */
export class InitialSchema1700000000000 implements MigrationInterface {
  name = 'InitialSchema1700000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Enable uuid-ossp early so subsequent migrations can use uuid_generate_v4()
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    // ── users ────────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "users" (
        "id"                   uuid NOT NULL DEFAULT uuid_generate_v4(),
        "email"                character varying NOT NULL,
        "passwordHash"         character varying NOT NULL,
        "firstName"            character varying NOT NULL,
        "lastName"             character varying NOT NULL,
        "role"                 character varying NOT NULL DEFAULT 'EMPLOYEE',
        "departmentId"         character varying,
        "branchId"             character varying,
        "avatarUrl"            character varying,
        "isActive"             boolean NOT NULL DEFAULT true,
        "lastLoginAt"          timestamp,
        "refreshTokenHash"     text,
        "passwordResetToken"   text,
        "passwordResetExpires" timestamp,
        "createdAt"            TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"            TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_users" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_users_email" ON "users" ("email")`,
    );

    // ── branches ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "branches" (
        "id"        uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"      character varying NOT NULL,
        "code"      character varying NOT NULL,
        "address"   character varying,
        "country"   character varying,
        "timezone"  character varying,
        "companyId" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_branches" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_branches_code" UNIQUE ("code")
      )
    `);

    // ── departments ──────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "departments" (
        "id"                   uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"                 character varying NOT NULL,
        "code"                 character varying NOT NULL,
        "description"          character varying,
        "managerId"            character varying,
        "branchId"             character varying,
        "parentDepartmentId"   character varying,
        "createdAt"            TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"            TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_departments" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_departments_code" UNIQUE ("code")
      )
    `);

    // ── locations ────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "locations" (
        "id"               uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"             character varying NOT NULL,
        "code"             character varying NOT NULL,
        "type"             character varying NOT NULL DEFAULT 'BUILDING',
        "address"          character varying,
        "parentLocationId" character varying,
        "branchId"         character varying,
        "createdAt"        TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"        TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_locations" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_locations_code" UNIQUE ("code")
      )
    `);

    // ── categories ───────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "categories" (
        "id"                       uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"                     character varying NOT NULL,
        "code"                     character varying NOT NULL,
        "description"              character varying,
        "parentCategoryId"         character varying,
        "icon"                     character varying,
        "defaultDepreciationRate"  numeric(5,2) NOT NULL DEFAULT 0,
        "defaultUsefulLifeMonths"  integer NOT NULL DEFAULT 36,
        "createdAt"                TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"                TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_categories" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_categories_code" UNIQUE ("code")
      )
    `);

    // ── vendors ──────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vendors" (
        "id"          uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"        character varying NOT NULL,
        "code"        character varying NOT NULL,
        "contactName" character varying,
        "email"       character varying,
        "phone"       character varying,
        "address"     character varying,
        "website"     character varying,
        "taxId"       character varying,
        "isActive"    boolean NOT NULL DEFAULT true,
        "notes"       character varying,
        "createdAt"   TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"   TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_vendors" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_vendors_code" UNIQUE ("code")
      )
    `);

    // ── assets ───────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "assets" (
        "id"                 uuid NOT NULL DEFAULT uuid_generate_v4(),
        "assetTag"           character varying NOT NULL,
        "publicTag"          character varying,
        "name"               character varying NOT NULL,
        "description"        character varying,
        "categoryId"         character varying,
        "departmentId"       character varying,
        "locationId"         character varying,
        "assignedToUserId"   character varying,
        "branchId"           character varying,
        "status"             character varying NOT NULL DEFAULT 'AVAILABLE',
        "condition"          character varying NOT NULL DEFAULT 'GOOD',
        "serialNumber"       character varying,
        "model"              character varying,
        "manufacturer"       character varying,
        "purchaseDate"       TIMESTAMP,
        "purchaseCost"       integer NOT NULL DEFAULT 0,
        "currency"           character varying NOT NULL DEFAULT 'USD',
        "warrantyExpiry"     TIMESTAMP,
        "insuranceExpiry"    date,
        "supplierId"         character varying,
        "imageUrl"           character varying,
        "isDigital"          boolean NOT NULL DEFAULT false,
        "depreciationMethod" character varying,
        "usefulLifeMonths"   integer,
        "salvageValue"       integer,
        "currentValue"       numeric(14,2),
        "createdAt"          TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"          TIMESTAMP NOT NULL DEFAULT now(),
        "deletedAt"          TIMESTAMP,
        CONSTRAINT "PK_assets" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_assets_assetTag_live"
         ON "assets" ("assetTag") WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_assets_publicTag_live"
         ON "assets" ("publicTag") WHERE "publicTag" IS NOT NULL AND "deletedAt" IS NULL`,
    );

    // ── asset_history_events ─────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "asset_history_events" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "assetId"       character varying NOT NULL,
        "action"        character varying NOT NULL,
        "description"   text NOT NULL,
        "previousValue" jsonb,
        "newValue"      jsonb,
        "performedById" character varying,
        "createdAt"     TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_asset_history_events" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_asset_history_asset_created"
         ON "asset_history_events" ("assetId", "createdAt")`,
    );

    // ── asset_notes ──────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "asset_notes" (
        "id"           uuid NOT NULL DEFAULT uuid_generate_v4(),
        "assetId"      character varying NOT NULL,
        "authorUserId" character varying NOT NULL,
        "content"      text NOT NULL,
        "createdAt"    TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_asset_notes" PRIMARY KEY ("id")
      )
    `);

    // ── asset_documents ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "asset_documents" (
        "id"               uuid NOT NULL DEFAULT uuid_generate_v4(),
        "assetId"          character varying NOT NULL,
        "title"            character varying NOT NULL,
        "fileUrl"          character varying NOT NULL,
        "fileType"         character varying,
        "fileSizeBytes"    integer NOT NULL DEFAULT 0,
        "storageKey"       character varying,
        "uploadedByUserId" character varying NOT NULL,
        "createdAt"        TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_asset_documents" PRIMARY KEY ("id")
      )
    `);

    // ── maintenance_records ──────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "maintenance_records" (
        "id"                 uuid NOT NULL DEFAULT uuid_generate_v4(),
        "assetId"            character varying NOT NULL,
        "title"              character varying NOT NULL,
        "description"        character varying,
        "type"               character varying NOT NULL DEFAULT 'SCHEDULED',
        "status"             character varying NOT NULL DEFAULT 'SCHEDULED',
        "vendorId"           character varying,
        "performedByUserId"  character varying,
        "cost"               integer NOT NULL DEFAULT 0,
        "currency"           character varying NOT NULL DEFAULT 'USD',
        "scheduledDate"      TIMESTAMP,
        "completedDate"      TIMESTAMP,
        "notes"              character varying,
        "recurrence"         jsonb,
        "parentRecordId"     character varying,
        "createdAt"          TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"          TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_maintenance_records" PRIMARY KEY ("id")
      )
    `);

    // ── asset_transfers ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "asset_transfers" (
        "id"                  uuid NOT NULL DEFAULT uuid_generate_v4(),
        "assetId"             character varying NOT NULL,
        "fromDepartmentId"    character varying NOT NULL,
        "toDepartmentId"      character varying NOT NULL,
        "requestedByUserId"   character varying NOT NULL,
        "approvedByUserId"    character varying,
        "status"              character varying NOT NULL DEFAULT 'PENDING',
        "rejectionReason"     character varying,
        "createdAt"           TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"           TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_asset_transfers" PRIMARY KEY ("id")
      )
    `);

    // ── notifications ────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notifications" (
        "id"        uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId"    character varying NOT NULL,
        "title"     character varying NOT NULL,
        "message"   character varying,
        "type"      character varying NOT NULL DEFAULT 'INFO',
        "isRead"    boolean NOT NULL DEFAULT false,
        "metadata"  text,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_notifications" PRIMARY KEY ("id")
      )
    `);

    // ── audit_logs ───────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "audit_logs" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "entityType"    character varying NOT NULL,
        "entityId"      character varying NOT NULL,
        "action"        character varying NOT NULL,
        "actorId"       character varying,
        "previousValue" jsonb,
        "newValue"      jsonb,
        "ipAddress"     character varying,
        "userAgent"     character varying,
        "createdAt"     TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_audit_logs" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_audit_logs_entity"    ON "audit_logs" ("entityType", "entityId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_audit_logs_actor"     ON "audit_logs" ("actorId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_audit_logs_createdAt" ON "audit_logs" ("createdAt")`,
    );

    // ── audit_sessions ───────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "audit_sessions" (
        "id"                uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"              character varying NOT NULL,
        "status"            character varying NOT NULL DEFAULT 'DRAFT',
        "scopeDepartmentId" character varying,
        "scopeLocationId"   character varying,
        "createdByUserId"   character varying,
        "completedAt"       TIMESTAMP,
        "createdAt"         TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"         TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_audit_sessions" PRIMARY KEY ("id")
      )
    `);

    // ── audit_items ──────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "audit_items" (
        "id"                 uuid NOT NULL DEFAULT uuid_generate_v4(),
        "auditSessionId"     character varying NOT NULL,
        "assetId"            character varying NOT NULL,
        "expectedLocationId" character varying,
        "result"             character varying NOT NULL DEFAULT 'PENDING',
        "note"               character varying,
        "checkedAt"          TIMESTAMP,
        "createdAt"          TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_audit_items" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_audit_items_session" ON "audit_items" ("auditSessionId")`,
    );

    // ── depreciation_postings ────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "depreciation_postings" (
        "id"          uuid NOT NULL DEFAULT uuid_generate_v4(),
        "assetId"     character varying NOT NULL,
        "periodStart" TIMESTAMP NOT NULL,
        "periodEnd"   TIMESTAMP NOT NULL,
        "amount"      numeric NOT NULL,
        "method"      character varying NOT NULL,
        "createdAt"   TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_depreciation_postings" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_depreciation_postings_asset_period"
         ON "depreciation_postings" ("assetId", "periodStart")`,
    );

    // ── inventory_items ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "inventory_items" (
        "id"             uuid NOT NULL DEFAULT uuid_generate_v4(),
        "sku"            character varying NOT NULL,
        "name"           character varying NOT NULL,
        "categoryId"     character varying,
        "unit"           character varying NOT NULL DEFAULT 'unit',
        "quantityOnHand" integer NOT NULL DEFAULT 0,
        "reorderLevel"   integer NOT NULL DEFAULT 5,
        "unitCost"       integer NOT NULL DEFAULT 0,
        "locationId"     character varying,
        "createdAt"      TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"      TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_inventory_items" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_inventory_items_sku" UNIQUE ("sku")
      )
    `);

    // ── inventory_movements ──────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "inventory_movements" (
        "id"          uuid NOT NULL DEFAULT uuid_generate_v4(),
        "itemId"      character varying NOT NULL,
        "type"        character varying NOT NULL,
        "quantity"    integer NOT NULL,
        "reason"      character varying,
        "actorUserId" character varying NOT NULL,
        "createdAt"   TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_inventory_movements" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_inventory_movements_item" ON "inventory_movements" ("itemId")`,
    );

    // ── software_licenses ────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "software_licenses" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"          character varying NOT NULL,
        "vendorId"      character varying,
        "licenseKey"    character varying NOT NULL,
        "type"          character varying NOT NULL DEFAULT 'SUBSCRIPTION',
        "billingPeriod" character varying NOT NULL DEFAULT 'YEARLY',
        "seatsTotal"    integer NOT NULL DEFAULT 1,
        "seatsUsed"     integer NOT NULL DEFAULT 0,
        "startDate"     TIMESTAMP,
        "expiryDate"    TIMESTAMP,
        "cost"          integer NOT NULL DEFAULT 0,
        "currency"      character varying NOT NULL DEFAULT 'USD',
        "autoRenew"     boolean NOT NULL DEFAULT false,
        "notes"         character varying,
        "createdAt"     TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"     TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_software_licenses" PRIMARY KEY ("id")
      )
    `);

    // ── license_seat_assignments ─────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "license_seat_assignments" (
        "id"           uuid NOT NULL DEFAULT uuid_generate_v4(),
        "licenseId"    character varying NOT NULL,
        "userId"       character varying NOT NULL,
        "assignedAt"   TIMESTAMP NOT NULL DEFAULT now(),
        "unassignedAt" TIMESTAMP,
        CONSTRAINT "PK_license_seat_assignments" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_license_seat_assignments_license"
         ON "license_seat_assignments" ("licenseId")`,
    );

    // ── purchase_orders ──────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "purchase_orders" (
        "id"              uuid NOT NULL DEFAULT uuid_generate_v4(),
        "poNumber"        character varying NOT NULL,
        "vendorId"        character varying,
        "status"          character varying NOT NULL DEFAULT 'DRAFT',
        "totalAmount"     integer NOT NULL DEFAULT 0,
        "currency"        character varying NOT NULL DEFAULT 'USD',
        "createdByUserId" character varying,
        "approvedByUserId" character varying,
        "approvedAt"      TIMESTAMP,
        "createdAt"       TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"       TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_purchase_orders" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_purchase_orders_poNumber" UNIQUE ("poNumber")
      )
    `);

    // ── purchase_order_line_items ────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "purchase_order_line_items" (
        "id"              uuid NOT NULL DEFAULT uuid_generate_v4(),
        "purchaseOrderId" character varying NOT NULL,
        "description"     character varying NOT NULL,
        "quantity"        integer NOT NULL DEFAULT 1,
        "receivedQuantity" integer NOT NULL DEFAULT 0,
        "unitCost"        integer NOT NULL DEFAULT 0,
        "category"        character varying,
        "kind"            character varying NOT NULL DEFAULT 'ASSET',
        "assetCategoryId" character varying,
        "inventoryItemId" character varying,
        "createdAt"       TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"       TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_purchase_order_line_items" PRIMARY KEY ("id")
      )
    `);

    // ── reservations ─────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "reservations" (
        "id"                 uuid NOT NULL DEFAULT uuid_generate_v4(),
        "assetId"            character varying NOT NULL,
        "reservedByUserId"   character varying NOT NULL,
        "startsAt"           TIMESTAMP NOT NULL,
        "endsAt"             TIMESTAMP NOT NULL,
        "purpose"            character varying,
        "cancellationReason" character varying,
        "status"             character varying NOT NULL DEFAULT 'PENDING',
        "createdAt"          TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_reservations" PRIMARY KEY ("id")
      )
    `);

    // ── api_keys ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "api_keys" (
        "id"          uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name"        character varying NOT NULL,
        "keyHash"     character varying NOT NULL,
        "prefix"      character varying,
        "scopes"      text NOT NULL DEFAULT '',
        "expiresAt"   TIMESTAMP,
        "revokedAt"   TIMESTAMP,
        "lastUsedAt"  TIMESTAMP,
        "createdAt"   TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"   TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_api_keys" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_api_keys_keyHash" UNIQUE ("keyHash")
      )
    `);

    // ── webhook_subscriptions ────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "webhook_subscriptions" (
        "id"                  uuid NOT NULL DEFAULT uuid_generate_v4(),
        "url"                 character varying NOT NULL,
        "secret"              character varying NOT NULL,
        "events"              text NOT NULL DEFAULT '',
        "isActive"            boolean NOT NULL DEFAULT true,
        "lastDeliveryAt"      TIMESTAMP,
        "lastDeliveryStatus"  integer,
        "lastDeliveryEvent"   character varying,
        "createdAt"           TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"           TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_webhook_subscriptions" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_webhook_subscriptions_url" UNIQUE ("url")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "webhook_subscriptions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "api_keys"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "reservations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "purchase_order_line_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "purchase_orders"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "license_seat_assignments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "software_licenses"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "inventory_movements"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "inventory_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "depreciation_postings"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "audit_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "audit_sessions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "audit_logs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "notifications"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "asset_transfers"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "maintenance_records"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "asset_documents"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "asset_notes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "asset_history_events"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "assets"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "vendors"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "categories"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "locations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "departments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "branches"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`);
  }
}
