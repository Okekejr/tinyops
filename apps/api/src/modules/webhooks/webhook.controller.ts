import {
  Controller,
  Post,
  Param,
  Req,
  Headers,
  Ip,
  Res,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { WebhookService } from './webhook.service';
import { WebhookRateLimiter } from './webhook-rate-limiter';

@Public()
@Controller('api/webhooks')
export class WebhookController {
  constructor(
    private readonly webhookService: WebhookService,
    private readonly rateLimiter: WebhookRateLimiter,
  ) {}

  @Post('rules/:ruleId')
  async receiveWebhook(
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string>,
    @Ip() ip: string,
    @Res() res: Response,
  ) {
    const limit = await this.rateLimiter.checkLimit(`ip:${ip}`, 120);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.setHeader('X-RateLimit-Limit', '120');
      res.setHeader('X-RateLimit-Remaining', '0');
      return res.status(429).json({
        error: 'rate_limit_exceeded',
        message: 'Too many requests to this endpoint. Please wait before retrying.',
        retryAfterSeconds: limit.retryAfterSeconds,
      });
    }

    const secret = headers['x-webhook-secret'] ?? '';
    const body = req.body ?? {};
    const bodySize = req.rawBody?.length ?? 0;
    const rawBody = req.rawBody ?? Buffer.from('{}');

    const result = await this.webhookService.receiveWebhook({
      ruleId,
      secret,
      headers,
      body,
      bodySize,
      rawBody,
      sourceIp: ip,
    });

    for (const [key, value] of Object.entries(result.headers)) {
      res.setHeader(key, value);
    }

    return res.status(result.statusCode).json(result.body);
  }
}
