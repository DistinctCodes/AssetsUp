import {
  Controller,
  Get,
  INestApplication,
  StreamableFile,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { ResponseTransformInterceptor } from './response-transform.interceptor';

@Controller()
class ProbeController {
  @Get('image')
  image() {
    return new StreamableFile(Buffer.from('png-bytes'), { type: 'image/png' });
  }

  @Get('json')
  json() {
    return { id: 'a1' };
  }
}

describe('ResponseTransformInterceptor over HTTP', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
      providers: [
        { provide: APP_INTERCEPTOR, useClass: ResponseTransformInterceptor },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('sends binary files as they are', async () => {
    const res = await request(app.getHttpServer()).get('/image').expect(200);

    expect(res.headers['content-type']).toBe('image/png');
    expect(res.body.toString()).toBe('png-bytes');
  });

  it('still wraps JSON', async () => {
    const res = await request(app.getHttpServer()).get('/json').expect(200);

    expect(res.body).toEqual({ success: true, data: { id: 'a1' } });
  });
});
