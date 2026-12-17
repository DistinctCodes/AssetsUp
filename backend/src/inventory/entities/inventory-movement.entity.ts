import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('inventory_movements')
export class InventoryMovement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  itemId: string;

  @Column()
  type: string;

  @Column({ type: 'integer' })
  quantity: number;

  @Column({ nullable: true })
  reason?: string;

  @Column()
  actorUserId: string;

  @CreateDateColumn()
  createdAt: Date;
}
