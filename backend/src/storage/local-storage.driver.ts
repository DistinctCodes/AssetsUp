import { BadRequestException } from '@nestjs/common';
import { createReadStream, promises as fs } from 'fs';
import { Readable } from 'stream';
import * as path from 'path';
import { StorageDriver } from './storage.driver';

export class LocalStorageDriver implements StorageDriver {
  private readonly root: string;

  constructor(root = path.resolve('uploads')) {
    this.root = path.resolve(root);
  }

  private resolveWithinRoot(key: string): string {
    const resolved = path.resolve(this.root, key);
    if (resolved !== this.root && !resolved.startsWith(this.root + path.sep)) {
      throw new BadRequestException('Invalid storage key');
    }
    return resolved;
  }

  async upload(key: string, file: Buffer): Promise<void> {
    const dest = this.resolveWithinRoot(key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, file);
  }

  getStream(key: string): Readable {
    return createReadStream(this.resolveWithinRoot(key));
  }

  async delete(key: string): Promise<void> {
    await fs.rm(this.resolveWithinRoot(key), { force: true });
  }
}
