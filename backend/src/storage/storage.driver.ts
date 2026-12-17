import { BadRequestException } from '@nestjs/common';
import { Readable } from 'stream';
import { S3StorageDriver } from './s3-storage.driver';
import { LocalStorageDriver } from './local-storage.driver';

export interface StorageDriver {
  upload(key: string, file: Buffer, mimeType: string): Promise<void>;
  getStream(key: string): Readable;
  delete(key: string): Promise<void>;
}

export function assertSafeStorageKey(key: string): void {
  if (
    !key ||
    key.startsWith('/') ||
    key.split('/').some((part) => part === '..' || part === '.')
  ) {
    throw new BadRequestException('Invalid storage key');
  }
}

export function createStorageDriver(
  env: NodeJS.ProcessEnv = process.env,
): StorageDriver {
  const driver = env.STORAGE_DRIVER ?? 'local';
  if (driver === 'local') return new LocalStorageDriver(env.STORAGE_ROOT);
  if (driver === 's3') return new S3StorageDriver(env);
  throw new Error(`Unsupported STORAGE_DRIVER: ${driver}`);
}
