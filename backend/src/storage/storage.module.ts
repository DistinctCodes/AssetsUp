import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';
import { createStorageDriver } from './storage.driver';

@Module({
  providers: [
    {
      provide: StorageService,
      useFactory: () => new StorageService(createStorageDriver()),
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}
