import { Injectable } from '@nestjs/common';
import { Readable } from 'stream';
import * as path from 'path';
import * as crypto from 'crypto';
import { sanitizeFilename } from '../common/utils/filename';
import { assertSafeStorageKey, StorageDriver } from './storage.driver';
import { LocalStorageDriver } from './local-storage.driver';

export interface StoredFile {
  key: string;
  size: number;
  mimeType: string;
}

export interface UploadOptions {
  folder: string;
  filename: string;
  mimeType: string;
}

/**
 * Shared, provider-agnostic file storage used by asset documents, photos and
 * bulk import. Select local disk or S3-compatible storage with STORAGE_DRIVER.
 */
@Injectable()
export class StorageService {
  constructor(
    private readonly driver: StorageDriver = new LocalStorageDriver(
      process.env.STORAGE_ROOT ?? path.resolve('uploads'),
    ),
  ) {}

  private createKey(folder: string, filename: string): string {
    const safeName = `${crypto.randomBytes(8).toString('hex')}-${sanitizeFilename(filename)}`;
    const key = path.posix.join(folder, safeName);
    assertSafeStorageKey(key);
    return key;
  }

  async upload(file: Buffer, opts: UploadOptions): Promise<StoredFile> {
    const key = this.createKey(opts.folder, opts.filename);
    await this.driver.upload(key, file, opts.mimeType);
    return { key, size: file.length, mimeType: opts.mimeType };
  }

  getStream(key: string): Readable {
    assertSafeStorageKey(key);
    return this.driver.getStream(key);
  }

  async delete(key: string): Promise<void> {
    assertSafeStorageKey(key);
    await this.driver.delete(key);
  }
}
