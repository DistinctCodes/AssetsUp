import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { StorageDriver } from './storage.driver';

export class S3StorageDriver implements StorageDriver {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.bucket = env.STORAGE_BUCKET ?? '';
    if (!this.bucket) {
      throw new Error('STORAGE_BUCKET is required when STORAGE_DRIVER=s3');
    }

    this.client = new S3Client({
      region: env.STORAGE_REGION ?? 'us-east-1',
      ...(env.STORAGE_ENDPOINT ? { endpoint: env.STORAGE_ENDPOINT } : {}),
      ...(env.STORAGE_FORCE_PATH_STYLE
        ? { forcePathStyle: env.STORAGE_FORCE_PATH_STYLE === 'true' }
        : {}),
      ...(env.STORAGE_ACCESS_KEY_ID && env.STORAGE_SECRET_ACCESS_KEY
        ? {
            credentials: {
              accessKeyId: env.STORAGE_ACCESS_KEY_ID,
              secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    });
  }

  async upload(key: string, file: Buffer, mimeType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: file,
        ContentType: mimeType,
      }),
    );
  }

  getStream(key: string): Readable {
    const client = this.client;
    const bucket = this.bucket;
    return Readable.from(
      (async function* () {
        const { Body } = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key }),
        );
        if (!Body)
          throw new Error(`S3 returned no body for storage key ${key}`);
        yield Buffer.from(await Body.transformToByteArray());
      })(),
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}
