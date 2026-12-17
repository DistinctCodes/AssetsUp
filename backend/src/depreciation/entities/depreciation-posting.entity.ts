import {
  Column,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  CreateDateColumn,
} from 'typeorm';

/**
 * Unique index on (assetId, periodStart) prevents a double-run of the monthly
 * cron from creating duplicate postings for the same asset and period.
 * See issue #1917.
 */
@Entity('depreciation_postings')
@Index('UQ_depreciation_postings_asset_period', ['assetId', 'periodStart'], {
  unique: true,
})
export class DepreciationPosting {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  assetId: string;

  @Column({ type: 'timestamp' })
  periodStart: Date;

  @Column({ type: 'timestamp' })
  periodEnd: Date;

  @Column({ type: 'numeric' })
  amount: number;

  @Column()
  method: string;

  @CreateDateColumn()
  createdAt: Date;
}
