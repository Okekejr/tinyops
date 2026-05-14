import { Module, Global, Inject, OnModuleDestroy } from '@nestjs/common';
import IORedis from 'ioredis';

@Global()
@Module({
  providers: [
    {
      provide: 'REDIS',
      useFactory: () => {
        if (!process.env.REDIS_URL) return null;
        return new IORedis(process.env.REDIS_URL, {
          maxRetriesPerRequest: null,
          commandTimeout: 5000,
        });
      },
    },
  ],
  exports: ['REDIS'],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  onModuleDestroy(): void {
    this.redis?.disconnect();
  }
}
