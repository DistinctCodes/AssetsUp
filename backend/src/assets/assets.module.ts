import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { Asset } from './entities/asset.entity';
import { AssetsService } from './assets.service';
import { AssetsController } from './assets.controller';
import { AssetLabelService } from './asset-label.service';
import { AssetsLifecycleModule } from './assets-lifecycle.module';
import { AssetHistoryModule } from './asset-history.module';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { ReservationsModule } from '../reservations/reservations.module';
import { Department } from '../departments/entities/department.entity';
import { User } from '../users/entities/user.entity';
import { AssetNote } from './entities/asset-note.entity';
import { AssetDocument } from './entities/asset-document.entity';
import { NotesDocsController } from './notes-docs.controller';
import { NotesDocsService } from './notes-docs.service';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    TypeOrmModule.forFeature([
      Asset,
      Department,
      User,
      AssetNote,
      AssetDocument,
    ]),
    AssetsLifecycleModule,
    AssetHistoryModule,
    AuditLogsModule,
    ReservationsModule,
    StorageModule,
  ],
  providers: [AssetsService, AssetLabelService, NotesDocsService],
  controllers: [AssetsController, NotesDocsController],
  exports: [AssetsService],
})
export class AssetsModule {}
