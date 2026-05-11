import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/exception-filter';
import { SchedulerService } from './modules/scheduler/scheduler.service';
import { WebhookService } from './modules/webhooks/webhook.service';
import { logger } from './common/logger';
import { appConfig } from './common/app-config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
  });

  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.set('trust proxy', 1);

  app.use(helmet());

  app.enableCors({
    origin: appConfig.frontendUrl,
    credentials: true,
  });

  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      max: 1000,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => {
        const orgId = (req as unknown as { user?: { orgId?: string } }).user?.orgId;
        return orgId ?? req.ip ?? 'anonymous';
      },
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());

  if (process.env.REDIS_URL) {
    try {
      const redis = new IORedis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
      const rulesQueue = new Queue('rules', { connection: redis });
      const scheduler = app.get(SchedulerService);
      scheduler.setQueue(rulesQueue);
      const webhookService = app.get(WebhookService);
      webhookService.setQueue(rulesQueue);
      logger.info('BullMQ scheduler connected to Redis');
    } catch (e) {
      logger.warn({ error: String(e) }, 'Failed to connect BullMQ — rules will not auto-schedule');
    }
  }

  app.enableShutdownHooks();

  const port = process.env.PORT ?? 3001;
  await app.listen(port);
  logger.info({ port }, 'API running');
}

bootstrap();
