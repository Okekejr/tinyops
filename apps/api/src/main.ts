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
import { appConfig, validateRequiredConfig } from './common/app-config';
import { QUEUE_NAMES } from './common/queue-config';

async function bootstrap() {
  const configResult = validateRequiredConfig();
  if (!configResult.valid) {
    console.error(
      `Missing required environment variables: ${configResult.missing.join(', ')}. ` +
      'The application cannot start without these. Check your .env file or deployment config.',
    );
    process.exit(1);
  }
  if (configResult.warnings.length > 0) {
    console.warn(
      `[config] Optional env vars missing: ${configResult.warnings.join(', ')}. ` +
      'Related features will return 503 until configured.',
    );
  }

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
        if (orgId) return orgId;
        if (req.ip) return req.ip;
        return `anon:${req.socket.remoteAddress ?? 'unknown'}`;
      },
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());

  if (appConfig.redisUrl) {
    try {
      const redis = new IORedis(appConfig.redisUrl, { maxRetriesPerRequest: null });
      const rulesQueue = new Queue(QUEUE_NAMES.RULES, { connection: redis });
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

  const port = appConfig.port;
  await app.listen(port);
  logger.info({ port }, 'API running');
}

bootstrap();
