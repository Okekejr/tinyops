import {
  Controller,
  Get,
  Put,
  Post,
  Param,
  Body,
  UseGuards,
  Req,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { OrganizationsService } from '../organizations/organizations.service';
import { PacksService } from './packs.service';
import { PACK_REGISTRY, notificationPreferencesSchema, type PlanType } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';
import { activatePackSchema, activatePrHealthSchema, activateDeploySafetySchema, activateCostGuardSchema } from './dto/activate-pack.dto';

@Controller('api/packs')
@UseGuards(JwtGuard, OrgGuard)
export class PacksController {
  constructor(
    private readonly packsService: PacksService,
    private readonly organizationsService: OrganizationsService,
  ) {}

  @Get()
  async listPacks(@Req() req: AuthenticatedRequest) {
    return this.packsService.listPacks(req.user.orgId);
  }

  @Get(':packId/status')
  async getStatus(
    @Req() req: AuthenticatedRequest,
    @Param('packId') packId: string,
  ) {
    return this.packsService.getPackStatus(req.user.orgId, packId);
  }

  @Get(':packId/rules')
  async getRules(
    @Req() req: AuthenticatedRequest,
    @Param('packId') packId: string,
  ) {
    return this.packsService.getPackRules(req.user.orgId, packId);
  }

  @Post(':packId/activate')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({
    action: 'pack.activated',
    resourceType: 'pack',
    getMetadata: (body) => ({ config: body }),
  })
  async activate(
    @Req() req: AuthenticatedRequest,
    @Param('packId') packId: string,
    @Body() body: unknown,
  ) {
    const pack = PACK_REGISTRY[packId];
    if (!pack) throw new AppException({ code: 'VALIDATION_FAILED', message: `Unknown pack: ${packId}`, status: HttpStatus.BAD_REQUEST });

    let validated: Record<string, unknown>;
    if (packId === 'pr-health') {
      validated = validate(activatePrHealthSchema, body);
    } else if (packId === 'deploy-safety') {
      validated = validate(activateDeploySafetySchema, body);
    } else if (packId === 'cost-guard') {
      validated = validate(activateCostGuardSchema, body);
    } else {
      validated = validate(activatePackSchema, body) as Record<string, unknown>;
    }

    const org = await this.organizationsService.findById(req.user.orgId);
    const plan = (org?.plan ?? 'free') as PlanType;
    return this.packsService.activatePack(req.user.orgId, packId, validated, plan);
  }

  @Post(':packId/deactivate')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'pack.deactivated', resourceType: 'pack' })
  async deactivate(
    @Req() req: AuthenticatedRequest,
    @Param('packId') packId: string,
  ) {
    return this.packsService.deactivatePack(req.user.orgId, packId);
  }

  @Get(':packId/notification-preferences')
  async getNotificationPreferences(
    @Req() req: AuthenticatedRequest,
    @Param('packId') packId: string,
  ) {
    const org = await this.organizationsService.findById(req.user.orgId);
    const prefs = (org?.notificationPreferences as Record<string, unknown>) ?? {};
    return prefs[packId] ?? {
      slackEnabled: false,
      slackChannel: '',
      emailEnabled: false,
      emailRecipients: [],
      dashboardOnly: true,
      threshold: 'warnings',
    };
  }

  @Put(':packId/notification-preferences')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'pack.notification_preferences_updated', resourceType: 'pack' })
  async updateNotificationPreferences(
    @Req() req: AuthenticatedRequest,
    @Param('packId') packId: string,
    @Body() body: Record<string, unknown>,
  ) {
    if (!PACK_REGISTRY[packId]) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Unknown pack: ${packId}`, status: HttpStatus.BAD_REQUEST });
    }
    const validated = validate(notificationPreferencesSchema, body);
    const org = await this.organizationsService.findById(req.user.orgId);
    const existing = (org?.notificationPreferences as Record<string, unknown>) ?? {};
    const updated = { ...existing, [packId]: validated };
    await this.organizationsService.updateNotificationPreferences(req.user.orgId, updated);
    return validated;
  }
}
