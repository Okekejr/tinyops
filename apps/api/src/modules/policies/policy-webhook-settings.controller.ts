import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Query,
  Body,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { AppException } from '../../common/app-exception';
import { appConfig } from '../../common/app-config';
import { PolicyWebhookService } from './policy-webhook.service';
import { PolicyEvaluationQueueService } from './policy-evaluation-queue.service';
import { validate } from '../../common/validate';
import { rotateSecretSchema, reEvaluateSchema, alertConfigSchema, limitOffsetSchema } from '@tinyops/shared';

@Controller('api/policy-webhooks')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class PolicyWebhookSettingsController {
  constructor(
    private readonly webhookService: PolicyWebhookService,
    private readonly evalQueueService: PolicyEvaluationQueueService,
  ) {}

  @Get('status')
  @Roles('owner', 'admin', 'member')
  async getStatus(@Req() req: AuthenticatedRequest) {
    return this.webhookService.getWebhookStatus(req.user.orgId);
  }

  @Post('generate-secret')
  @Roles('owner', 'admin')
  @HttpCode(200)
  @Audit({ action: 'policy_webhook.secret_generated', resourceType: 'organization' })
  async generateSecret(@Req() req: AuthenticatedRequest) {
    const plaintext = await this.webhookService.generateSecret(req.user.orgId);
    if (!plaintext) {
      throw new AppException({
        code: 'CONFLICT',
        message: 'A webhook secret already exists. Use rotate-secret instead.',
        status: HttpStatus.CONFLICT,
      });
    }

    const apiUrl = appConfig.apiUrl;
    return {
      secret: plaintext,
      webhookUrl: `${apiUrl}/api/webhooks/github/${req.user.orgId}`,
    };
  }

  @Post('rotate-secret')
  @Roles('owner', 'admin')
  @HttpCode(200)
  @Audit({ action: 'policy_webhook.secret_rotated', resourceType: 'organization' })
  async rotateSecret(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const { gracePeriodHours } = validate(rotateSecretSchema, body);
    const result = await this.webhookService.rotateSecret(req.user.orgId, gracePeriodHours);
    return {
      newSecret: result.newSecret,
      previousSecretExpiresAt: result.oldSecretExpiresAt.toISOString(),
      gracePeriodHours,
    };
  }

  @Get('deliveries')
  @Roles('owner', 'admin')
  async getDeliveries(
    @Req() req: AuthenticatedRequest,
    @Query('limit') limitStr?: string,
    @Query('offset') offsetStr?: string,
    @Query('evalStatus') evalStatus?: string,
  ) {
    const { limit, offset } = validate(limitOffsetSchema, { limit: limitStr ?? 20, offset: offsetStr ?? 0 });
    return this.webhookService.getDeliveries(req.user.orgId, limit, offset, evalStatus);
  }

  @Get('deliveries/stats')
  @Roles('owner', 'admin')
  async getDeliveryStats(@Req() req: AuthenticatedRequest) {
    return this.webhookService.getDeliveryStats(req.user.orgId, 7);
  }

  @Get('deliveries/last')
  @Roles('owner', 'admin', 'member')
  async getLastDelivery(@Req() req: AuthenticatedRequest) {
    const result = await this.webhookService.getLastDelivery(req.user.orgId);
    return result ?? { receivedAt: null };
  }

  @Post('test-ping')
  @Roles('owner', 'admin')
  @HttpCode(200)
  async testPing(@Req() req: AuthenticatedRequest) {
    await this.webhookService.logDelivery({
      orgId: req.user.orgId,
      status: 'accepted',
      statusCode: 200,
      event: 'ping',
      signatureValid: 'synthetic',
      rejectReason: null,
    });
    return { delivered: true };
  }

  @Get('secret')
  @Roles('owner', 'admin')
  @Audit({ action: 'policy_webhook.secret_viewed', resourceType: 'organization' })
  async getSecret(@Req() req: AuthenticatedRequest) {
    const secrets = await this.webhookService.getDecryptedSecret(req.user.orgId);
    if (!secrets.current) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'No webhook secret configured',
        status: HttpStatus.NOT_FOUND,
      });
    }
    return { secret: secrets.current };
  }

  @Delete('secret')
  @Roles('owner')
  @HttpCode(200)
  @Audit({ action: 'policy_webhook.verification_disabled', resourceType: 'organization' })
  async deleteSecret(@Req() req: AuthenticatedRequest) {
    await this.webhookService.deleteSecret(req.user.orgId);
    return { disabled: true };
  }

  @Post('re-evaluate')
  @Roles('owner', 'admin')
  @HttpCode(200)
  @Audit({ action: 'policy_webhook.re_evaluate', resourceType: 'organization' })
  async reEvaluate(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const data = validate(reEvaluateSchema, body);
    const count = await this.evalQueueService.queueReEvaluation(
      req.user.orgId,
      data.repo,
      data.prNumber,
    );
    return { ok: true, queued: count };
  }

  @Get('rate-limit-status')
  @Roles('owner', 'admin', 'member')
  async getRateLimitStatus(@Req() req: AuthenticatedRequest) {
    return this.webhookService.getRateLimitStatus(req.user.orgId);
  }

  @Get('health-history')
  @Roles('owner', 'admin', 'member')
  async getHealthHistory(@Req() req: AuthenticatedRequest) {
    return this.webhookService.getHealthHistory(req.user.orgId);
  }

  @Get('enforcement-gaps')
  @Roles('owner', 'admin')
  async getEnforcementGaps(@Req() req: AuthenticatedRequest) {
    return this.webhookService.getEnforcementGaps(req.user.orgId);
  }

  @Get('alert-config')
  @Roles('owner', 'admin')
  async getAlertConfig(@Req() req: AuthenticatedRequest) {
    return this.webhookService.getAlertConfig(req.user.orgId);
  }

  @Put('alert-config')
  @Roles('owner', 'admin')
  @HttpCode(200)
  async updateAlertConfig(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const data = validate(alertConfigSchema, body);
    await this.webhookService.updateAlertConfig(req.user.orgId, data);
    return { ok: true };
  }
}
