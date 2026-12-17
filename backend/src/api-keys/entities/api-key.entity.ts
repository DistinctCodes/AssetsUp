import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * A persisted API key. Only `keyHash` is stored: the raw key is returned once
 * at creation and never kept anywhere, so a database leak does not disclose
 * usable credentials. `prefix` is the short visible fragment users recognise in
 * the settings list.
 */
@Entity('api_keys')
export class ApiKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Index({ unique: true })
  @Column()
  keyHash: string;

  /** Short display fragment of the raw key, e.g. `ak_9f2c`. */
  @Column({ type: 'varchar', nullable: true })
  prefix?: string | null;

  /** Comma-separated scope names (simple-array column). */
  @Column({ type: 'simple-array', default: '' })
  scopes: string[];

  /** When the key stops being valid; `null` means it never expires. */
  @Column({ type: 'timestamp', nullable: true })
  expiresAt: Date | null;

  /** Set when the key is revoked; a revoked key never validates again. */
  @Column({ type: 'timestamp', nullable: true })
  revokedAt: Date | null;

  /** Updated opportunistically when the key authenticates a request. */
  @Column({ type: 'timestamp', nullable: true })
  lastUsedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
