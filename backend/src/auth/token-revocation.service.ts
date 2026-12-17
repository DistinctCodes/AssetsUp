import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, RedisClientType } from 'redis';

/**
 * Redis-backed store for revoked refresh-token JTIs.
 *
 * Each JTI is stored as a Redis key with a TTL equal to the token's remaining
 * lifetime, so entries expire automatically and no manual pruning is needed.
 * This is shared across all server replicas, which the previous in-process
 * Map was not. See issue #1919.
 */
@Injectable()
export class TokenRevocationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TokenRevocationService.name);
  private client!: RedisClientType;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    this.client = createClient({
      socket: {
        host: this.config.get<string>('REDIS_HOST') ?? 'localhost',
        port: Number(this.config.get<string>('REDIS_PORT') ?? 6379),
      },
    }) as RedisClientType;

    this.client.on('error', (err: unknown) =>
      this.logger.error('Redis client error', err),
    );

    await this.client.connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.quit();
  }

  /**
   * Marks a JTI as revoked. The key expires at the token's own `exp` time so
   * the Redis set never grows unbounded.
   */
  async revoke(jti: string, exp: number): Promise<void> {
    const ttlSeconds = Math.max(1, exp - Math.floor(Date.now() / 1000));
    await this.client.set(`revoked_jti:${jti}`, '1', { EX: ttlSeconds });
  }

  /** Returns true if the JTI has been explicitly revoked. */
  async isRevoked(jti: string): Promise<boolean> {
    const value = await this.client.get(`revoked_jti:${jti}`);
    return value !== null;
  }
}
