import { Module, Global } from '@nestjs/common';
import IORedis from 'ioredis';

@Global()
@Module({
  providers: [
    {
      provide: 'REDIS',
      useFactory: () => {
        if (!process.env.REDIS_URL) return null;
        return new IORedis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
      },
    },
  ],
  exports: ['REDIS'],
})
export class RedisModule {}
