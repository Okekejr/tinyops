import { Controller, Post, Req, Res, HttpCode, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { ResendWebhookThrottleGuard } from '../../common/guards/resend-webhook-throttle.guard';
import { ResendWebhookService } from './resend-webhook.service';

@Public()
@Controller('webhooks/resend')
export class ResendWebhookController {
  constructor(private readonly resendWebhookService: ResendWebhookService) {}

  @UseGuards(ResendWebhookThrottleGuard)
  @Post()
  @HttpCode(200)
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ) {
    const svixId = req.headers['svix-id'] as string;
    const svixTimestamp = req.headers['svix-timestamp'] as string;
    const svixSignature = req.headers['svix-signature'] as string;

    if (!svixId || !svixTimestamp || !svixSignature) {
      return res.status(400).json({ error: 'Missing svix headers' });
    }

    const rawBody = req.rawBody;
    if (!rawBody) {
      return res
        .status(400)
        .json({ error: 'Missing raw body — ensure rawBody is enabled' });
    }

    try {
      const event = this.resendWebhookService.verifySignature(rawBody, {
        'svix-id': svixId,
        'svix-timestamp': svixTimestamp,
        'svix-signature': svixSignature,
      });

      const result = await this.resendWebhookService.handleEvent(event);
      return res.json(result);
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  }
}
