import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AssetTransfer } from './entities/asset-transfer.entity';
import { Asset } from '../assets/entities/asset.entity';
import { TransfersService } from './transfers.service';
import { TransfersController } from './transfers.controller';
import { AssetHistoryModule } from '../assets/asset-history.module';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([AssetTransfer, Asset]),
    AssetHistoryModule,
    AuditLogsModule,
  ],
  providers: [TransfersService],
  controllers: [TransfersController],
  exports: [TransfersService],
})
export class TransfersModule {}
