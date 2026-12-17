import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Reservation } from './entities/reservation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { CreateReservationDto } from './dto/create-reservation.dto';
import { validateReservationEligibility } from './femaleotaku-reservation-eligibility.helper';
import { isReservationOverlapViolation } from './femaleotaku-reservation-overlap.helper';
import {
  getReservationAvailability,
  parseAvailabilityQuery,
} from './femaleotaku-reservation-availability.helper';

@Injectable()
export class ReservationsService {
  constructor(
    @InjectRepository(Reservation)
    private readonly reservationRepo: Repository<Reservation>,
    @InjectRepository(Asset)
    private readonly assetRepo: Repository<Asset>,
    private readonly dataSource: DataSource,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  async create(
    dto: CreateReservationDto,
    userId: string,
  ): Promise<Reservation> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);

    if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime())) {
      throw new BadRequestException('Invalid date format');
    }
    if (endsAt <= startsAt) {
      throw new BadRequestException('endsAt must be after startsAt');
    }

    const asset = await this.assetRepo.findOneBy({ id: dto.assetId });
    if (!asset) {
      throw new NotFoundException('Asset not found');
    }

    const eligibility = validateReservationEligibility({
      assetStatus: asset.status,
      startsAt,
      endsAt,
    });
    if (!eligibility.ok) {
      throw new BadRequestException(eligibility.reason);
    }

    return this.dataSource.transaction(async (manager) => {
      const overlap = await manager.query(
        `SELECT id FROM reservations
         WHERE "assetId" = $1
           AND status IN ('PENDING', 'CONFIRMED')
           AND "startsAt" < $3
           AND "endsAt" > $2
         LIMIT 1`,
        [dto.assetId, startsAt, endsAt],
      );

      if (overlap.length > 0) {
        throw new ConflictException(
          'Asset is already reserved during the requested time window',
        );
      }

      const reservation = manager.create(Reservation, {
        assetId: dto.assetId,
        reservedByUserId: userId,
        startsAt,
        endsAt,
        purpose: dto.purpose,
        status: 'PENDING',
      });

      try {
        return await manager.save(Reservation, reservation);
      } catch (err) {
        const driverErr = (err as { driverError?: unknown })?.driverError ?? err;
        if (isReservationOverlapViolation(driverErr) || isReservationOverlapViolation(err)) {
          throw new ConflictException(
            'Asset is already reserved during the requested time window',
          );
        }
        throw err;
      }
    });
  }

  async findAll(filters: {
    assetId?: string;
    userId?: string;
    from?: string;
    to?: string;
    status?: string;
  }): Promise<Reservation[]> {
    const qb = this.reservationRepo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.asset', 'asset')
      // Only the public user columns: a full User row carries password and
      // token hashes.
      .leftJoin('r.reservedBy', 'reservedBy')
      .addSelect([
        'reservedBy.id',
        'reservedBy.firstName',
        'reservedBy.lastName',
        'reservedBy.email',
      ]);

    if (filters.assetId) {
      qb.andWhere('r.assetId = :assetId', { assetId: filters.assetId });
    }
    if (filters.userId) {
      qb.andWhere('r.reservedByUserId = :userId', { userId: filters.userId });
    }
    if (filters.from) {
      qb.andWhere('r.startsAt >= :from', { from: new Date(filters.from) });
    }
    if (filters.to) {
      qb.andWhere('r.endsAt <= :to', { to: new Date(filters.to) });
    }
    if (filters.status) {
      qb.andWhere('r.status = :status', { status: filters.status });
    }

    qb.orderBy('r.startsAt', 'DESC');

    return qb.getMany();
  }

  async getAvailability(
    assetId: string,
    from: string,
    to: string,
  ) {
    let parsed: { from: Date; to: Date };
    try {
      parsed = parseAvailabilityQuery({ from, to });
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Invalid availability window',
      );
    }

    const reservations = await this.reservationRepo
      .createQueryBuilder('r')
      .select(['r.startsAt', 'r.endsAt', 'r.status'])
      .where('r.assetId = :assetId', { assetId })
      .andWhere('r.status IN (:...statuses)', {
        statuses: ['PENDING', 'CONFIRMED'],
      })
      .andWhere('r.startsAt < :to', { to: parsed.to })
      .andWhere('r.endsAt > :from', { from: parsed.from })
      .orderBy('r.startsAt', 'ASC')
      .getMany();

    return getReservationAvailability(
      reservations.map((r) => ({
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        status: r.status as 'PENDING' | 'CONFIRMED',
      })),
      { from, to },
    );
  }

  async cancel(
    id: string,
    userId: string,
    role: string,
    reason?: string,
  ): Promise<Reservation> {
    const reservation = await this.reservationRepo.findOneBy({ id });
    if (!reservation) {
      throw new NotFoundException('Reservation not found');
    }

    const isOwner = reservation.reservedByUserId === userId;
    const canCancel =
      isOwner || role === 'ADMIN' || role === 'MANAGER';

    if (!canCancel) {
      throw new ForbiddenException(
        'You can only cancel your own reservations unless you are a manager or admin',
      );
    }

    if (
      reservation.status === 'CANCELLED' ||
      reservation.status === 'COMPLETED'
    ) {
      throw new BadRequestException(
        `Cannot cancel a reservation with status ${reservation.status}`,
      );
    }

    reservation.status = 'CANCELLED';
    reservation.cancellationReason = reason || null;
    const saved = await this.reservationRepo.save(reservation);
    this.events?.emit('reservation.cancelled', {
      reservation: saved,
      actorId: userId,
    });
    return saved;
  }

  async confirm(id: string, role: string): Promise<Reservation> {
    if (role !== 'ADMIN' && role !== 'MANAGER') {
      throw new ForbiddenException('Only managers or admins can confirm reservations');
    }

    const reservation = await this.reservationRepo.findOneBy({ id });
    if (!reservation) {
      throw new NotFoundException('Reservation not found');
    }

    if (reservation.status !== 'PENDING') {
      throw new BadRequestException(
        `Cannot confirm a reservation with status ${reservation.status}`,
      );
    }

    reservation.status = 'CONFIRMED';
    const saved = await this.reservationRepo.save(reservation);
    this.events?.emit('reservation.confirmed', { reservation: saved });
    return saved;
  }
}
