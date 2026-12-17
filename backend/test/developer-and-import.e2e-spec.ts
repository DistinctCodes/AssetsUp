import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import * as http from 'http';

process.env.JWT_SECRET ??= 'e2e-jwt-secret-that-is-at-least-32-chars';
process.env.JWT_REFRESH_SECRET ??= 'e2e-refresh-secret-that-is-at-least-32-chars';
process.env.BCRYPT_ROUNDS ??= '4';
process.env.DB_HOST ??= 'localhost';
process.env.DB_PORT ??= '5432';
process.env.DB_USERNAME ??= 'postgres';
process.env.DB_PASSWORD ??= 'postgres';
process.env.DB_DATABASE ??= 'assetsup_test';

// Imported after the env defaults above so AppModule reads them.
// eslint-disable-next-line
import { AppModule } from '../src/app.module';
import { User, UserRole } from '../src/users/entities/user.entity';
import {
  IBINOLA_WEBHOOK_SIGNATURE_HEADER,
  IBINOLA_WEBHOOK_TIMESTAMP_HEADER,
  verifyWebhookDelivery,
} from '../src/webhooks/ibinola-webhook-delivery-signature.helper';

/**
 * End-to-end coverage for the developer-settings and bulk-import surfaces
 * (#1904, #1903, #1902, #1901): real guards, real persistence, real HTTP.
 */
describe('Developer settings and asset import (e2e)', () => {
  let app: INestApplication;
  const employeeEmail = `e2e-employee-${Date.now()}@example.com`;
  const adminEmail = `e2e-admin-${Date.now()}@example.com`;
  const password = 'Password123!';
  let employeeToken: string;
  let adminToken: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    await app.get(DataSource).synchronize(true);

    await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        firstName: 'Imp',
        lastName: 'Employee',
        email: employeeEmail,
        password,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        firstName: 'Ad',
        lastName: 'Min',
        email: adminEmail,
        password,
      })
      .expect(201);

    const users = app.get(DataSource).getRepository(User);
    await users.update({ email: adminEmail }, { role: UserRole.ADMIN });

    employeeToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: employeeEmail, password })
        .expect(200)
    ).body.data.accessToken;
    adminToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: adminEmail, password })
        .expect(200)
    ).body.data.accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  describe('developer API keys (#1904)', () => {
    let keyId: string;
    let secret: string;

    it('rejects unauthenticated and non-admin callers', async () => {
      await http().get('/api/developer/api-keys').expect(401);
      await http()
        .get('/api/developer/api-keys')
        .set('Authorization', `Bearer ${employeeToken}`)
        .expect(403);
    });

    it('creates a key and returns the raw secret once', async () => {
      const res = await http()
        .post('/api/developer/api-keys')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'E2E key', scopes: ['assets:read'] })
        .expect(201);
      keyId = res.body.data.key.id;
      secret = res.body.data.secret;
      expect(secret).toMatch(/^ak_[0-9a-f]{48}$/);
      expect(res.body.data.key.isActive).toBe(true);
      expect(Object.keys(res.body.data.key)).not.toContain('keyHash');
    });

    it('lists the key without ever returning the secret', async () => {
      const res = await http()
        .get('/api/developer/api-keys')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(JSON.stringify(res.body.data)).not.toContain(secret);
      expect(res.body.data[0].scopes).toEqual(['assets:read']);
    });

    it('revokes the key so it disappears from the active list', async () => {
      const res = await http()
        .delete(`/api/developer/api-keys/${keyId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.data.isActive).toBe(false);
    });
  });

  describe('developer webhooks (#1903, #1902)', () => {
    let webhookId: string;
    let signingSecret: string;
    let receiver: http.Server;
    let received: { body: string; headers: http.IncomingHttpHeaders } | undefined;
    let receiverUrl: string;

    beforeAll(async () => {
      receiver = http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          received = { body, headers: req.headers };
          res.statusCode = 200;
          res.end('ok');
        });
      });
      await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
      const address = receiver.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      receiverUrl = `http://127.0.0.1:${port}/hook`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => receiver.close(() => resolve()));
    });

    it('rejects unauthenticated and non-admin callers', async () => {
      await http().get('/api/developer/webhooks').expect(401);
      await http()
        .get('/api/developer/webhooks')
        .set('Authorization', `Bearer ${employeeToken}`)
        .expect(403);
    });

    it('creates a subscription and returns the signing secret once', async () => {
      const res = await http()
        .post('/api/developer/webhooks')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ url: receiverUrl, events: ['asset.created'] })
        .expect(201);
      webhookId = res.body.data.id;
      signingSecret = res.body.data.signingSecret;
      expect(signingSecret).toMatch(/^whsec_/);
      expect(res.body.data.events).toEqual(['asset.created']);
      expect(Object.keys(res.body.data)).not.toContain('secret');
    });

    it('lists subscriptions without the signing secret', async () => {
      const res = await http()
        .get('/api/developer/webhooks')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(JSON.stringify(res.body.data)).not.toContain(signingSecret);
    });

    it('tests the webhook and delivers a timestamped, verifiable signature', async () => {
      const res = await http()
        .post(`/api/developer/webhooks/${webhookId}/test`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(201);
      expect(res.body.data.status).toBe(200);

      expect(received).toBeDefined();
      expect(received!.headers[IBINOLA_WEBHOOK_TIMESTAMP_HEADER]).toBeDefined();
      expect(
        verifyWebhookDelivery(
          received!.body,
          received!.headers[IBINOLA_WEBHOOK_SIGNATURE_HEADER] as string,
          received!.headers[IBINOLA_WEBHOOK_TIMESTAMP_HEADER] as string,
          signingSecret,
        ),
      ).toBe(true);
    });

    it('rotates the signing secret and returns the new one once', async () => {
      const res = await http()
        .post(`/api/developer/webhooks/${webhookId}/rotate-secret`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(201);
      expect(res.body.data.signingSecret).toMatch(/^whsec_/);
      expect(res.body.data.signingSecret).not.toBe(signingSecret);
      signingSecret = res.body.data.signingSecret;
    });

    it('deletes the subscription', async () => {
      await http()
        .delete(`/api/developer/webhooks/${webhookId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const res = await http()
        .get('/api/developer/webhooks')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.data).toHaveLength(0);
    });
  });

  describe('bulk asset import (#1901)', () => {
    const csv = [
      'assetTag,name,category,serialNumber,manufacturer,model,status,condition,purchaseDate,purchaseCost',
      'AST-E2E-IMP-1,E2E Laptop,missing-category,SN-9,Acme,X1,AVAILABLE,GOOD,2026-01-02,1200.50',
      ',Row without tag',
      'AST-E2E-IMP-2,E2E Monitor',
    ].join('\n');

    it('rejects unauthenticated and employee callers', async () => {
      await http().get('/api/assets/import-template').expect(401);
      await http()
        .post('/api/assets/import')
        .set('Authorization', `Bearer ${employeeToken}`)
        .expect(403);
    });

    it('serves the import template with assetTag, not assetId', async () => {
      const res = await http()
        .get('/api/assets/import-template')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.text).toContain('assetTag');
      expect(res.text).not.toContain('assetId');
    });

    it('validates without writing on a dry run', async () => {
      const res = await http()
        .post('/api/assets/import')
        .set('Authorization', `Bearer ${adminToken}`)
        .field('dryRun', 'true')
        .attach('file', Buffer.from(csv), 'import.csv')
        .expect(201);
      expect(res.body.data.dryRun).toBe(true);
      expect(res.body.data.valid).toBe(2);
      expect(res.body.data.invalid).toBe(1);
      expect(res.body.data.created).toBe(0);
      expect(res.body.data.errors[0].row).toBe(3);
    });

    it('persists the valid rows when dryRun is off', async () => {
      const res = await http()
        .post('/api/assets/import')
        .set('Authorization', `Bearer ${adminToken}`)
        .field('dryRun', 'false')
        .attach('file', Buffer.from(csv), 'import.csv')
        .expect(201);
      expect(res.body.data.created).toBe(2);

      const list = await http()
        .get('/api/assets')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const tags: string[] = list.body.data.items.map((asset: { assetTag: string }) => asset.assetTag);
      expect(tags).toEqual(expect.arrayContaining(['AST-E2E-IMP-1', 'AST-E2E-IMP-2']));
    });
  });
});
