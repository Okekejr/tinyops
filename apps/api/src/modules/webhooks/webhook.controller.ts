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

@Public()
@Controller('api/webhooks')
export class WebhookController {
  constructor(private readonly webhookService: WebhookService) {}

  @Post('rules/:ruleId')
  async receiveWebhook(
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string>,
    @Ip() ip: string,
    @Res() res: Response,
  ) {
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
