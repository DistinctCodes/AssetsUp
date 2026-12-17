import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Asset } from '../assets/entities/asset.entity';
import { ExportService } from '../common/services/export.service';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Asset])],
  providers: [ReportsService, ExportService],
  controllers: [ReportsController],
  exports: [ReportsService],
})
export class ReportsModule {}
