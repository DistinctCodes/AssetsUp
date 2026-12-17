import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * A registered outbound webhook subscription (#1903). `secret` signs outbound
 * deliveries (HMAC-SHA256 over `"<timestamp>.<payload>"`); it is shown to the
 * operator once at creation or rotation and after that never leaves the server
 * except inside the signature header.
 */
@Entity('webhook_subscriptions')
export class WebhookSubscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column()
  url: string;

  @Column()
  secret: string;

  /** Comma-separated event names this subscription listens to. */
  @Column({ type: 'simple-array', default: '' })
  events: string[];

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  /** Outcome of the most recent delivery attempt, for the settings list. */
  @Column({ type: 'timestamp', nullable: true })
  lastDeliveryAt: Date | null;

  @Column({ type: 'integer', nullable: true })
  lastDeliveryStatus: number | null;

  @Column({ type: 'varchar', nullable: true })
  lastDeliveryEvent: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
