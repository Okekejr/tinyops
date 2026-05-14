import { Controller, Post, Body, Headers, UnauthorizedException, InternalServerErrorException } from '@nestjs/common';
import { LifecycleSchedulerService } from './lifecycle-scheduler.service';
import { Public } from '../auth/decorators/public.decorator';
import { appConfig } from '../../common/app-config';
import { timingSafeEqual } from 'crypto';

@Controller('lifecycle')
export class LifecycleController {
  constructor(private readonly scheduler: LifecycleSchedulerService) {}

  @Public()
  @Post('start')
  async startSequence(
    @Body() body: { userId: string; orgId: string },
    @Headers('x-internal-secret') internalSecret?: string,
  ): Promise<{ started: boolean }> {
    const expected = appConfig.internalApiSecret;
    if (!expected || expected.length < 32) {
      throw new InternalServerErrorException('Internal API secret not configured');
    }

    if (!internalSecret || internalSecret.length !== expected.length ||
        !timingSafeEqual(Buffer.from(internalSecret), Buffer.from(expected))) {
      throw new UnauthorizedException('Invalid internal secret');
    }

    if (!body.userId || !body.orgId) {
      return { started: false };
    }
    await this.scheduler.startSequence(body.userId, body.orgId);
    return { started: true };
  }
}
