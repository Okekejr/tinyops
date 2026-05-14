import {
  Controller,
  Get,
  Patch,
  Post,
  Delete,
  Req,
  Body,
  Query,
  UseGuards,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { SkipDeletionCheck } from '../auth/decorators/skip-deletion-check.decorator';
import { SkipOrgDeletionCheck } from '../auth/decorators/skip-org-deletion-check.decorator';
import { OrganizationsService } from './organizations.service';
import { StorageService } from '../../common/services/storage.service';
import { logger } from '../../common/logger';

const log = logger.child({ service: 'OrganizationsController' });
import { updateOrgSchema } from './dto/update-org.dto';
import { SlugCheckThrottleGuard } from '../../common/guards/simple-throttle.guard';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]*[a-z0-9]$/;
const AVATAR_KEY_REGEX = /^avatars\/[a-f0-9-]+\/\d+\.(webp|jpg|png)$/;
const MAX_AVATAR_SIZE = 2_097_152; // 2MB
const ALLOWED_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

@Controller('api/org')
export class OrganizationsController {
  constructor(
    private readonly organizationsService: OrganizationsService,
    private readonly storage: StorageService,
  ) {}

  @Get('profile')
  @UseGuards(JwtGuard, OrgGuard)
  async getProfile(@Req() req: AuthenticatedRequest) {
    const org = await this.organizationsService.findById(req.user.orgId);
    if (!org) return {};
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      plan: org.plan,
      timezone: org.timezone,
      githubAvatarUrl: org.githubAvatarUrl,
      avatarUrl: org.avatarUrl,
      createdAt: org.createdAt,
      updatedAt: org.updatedAt,
    };
  }

  @Patch('profile')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({
    action: 'org.profile_updated',
    resourceType: 'organization',
    getMetadata: (body) => body as Record<string, unknown>,
  })
  async updateProfile(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    const data = validate(updateOrgSchema, body, HttpStatus.UNPROCESSABLE_ENTITY);

    if (!data.name && !data.slug && !data.timezone) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'No fields to update', status: HttpStatus.UNPROCESSABLE_ENTITY });
    }

    const updated = await this.organizationsService.updateOrg(req.user.orgId, data);
    return {
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      timezone: updated.timezone,
    };
  }

  @Post('avatar/presign')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getAvatarUploadUrl(
    @Req() req: AuthenticatedRequest,
    @Body() body: { contentType?: string },
  ) {
    if (!this.storage.isConfigured()) {
      throw new AppException({ code: 'SERVICE_UNAVAILABLE', message: 'Storage is not configured', status: HttpStatus.SERVICE_UNAVAILABLE });
    }

    const contentType = body.contentType;
    if (!contentType || !ALLOWED_CONTENT_TYPES.includes(contentType)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Content type must be image/png, image/jpeg, or image/webp',
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
    }

    const ext = contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/png' ? 'png' : 'webp';
    const key = `avatars/${req.user.orgId}/${Date.now()}.${ext}`;
    const uploadUrl = await this.storage.generateUploadUrl(key, contentType);
    const publicUrl = this.storage.getPublicUrl(key);

    return { uploadUrl, key, publicUrl };
  }

  @Patch('avatar')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({
    action: 'org.avatar_updated',
    resourceType: 'organization',
  })
  async confirmAvatar(@Req() req: AuthenticatedRequest, @Body() body: { key?: string }) {
    if (!this.storage.isConfigured()) {
      throw new AppException({ code: 'SERVICE_UNAVAILABLE', message: 'Storage is not configured', status: HttpStatus.SERVICE_UNAVAILABLE });
    }

    const key = body.key;
    if (!key || !AVATAR_KEY_REGEX.test(key)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invalid avatar key', status: HttpStatus.BAD_REQUEST });
    }

    if (!key.startsWith(`avatars/${req.user.orgId}/`)) {
      throw new AppException({ code: 'FORBIDDEN', message: 'Insufficient permissions for this action', status: HttpStatus.FORBIDDEN, recoverable: false });
    }

    const size = await this.storage.getObjectSize(key);
    if (size > MAX_AVATAR_SIZE) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Avatar must be under 2MB', status: HttpStatus.PAYLOAD_TOO_LARGE });
    }

    const org = await this.organizationsService.findById(req.user.orgId);
    if (org?.avatarUrl) {
      const oldKey = this.storage.extractKeyFromUrl(org.avatarUrl);
      if (oldKey && oldKey !== key) {
        await this.storage.deleteObject(oldKey)
          .catch((error) => log.warn({ error: String(error), key: oldKey }, 'Failed to delete old avatar'));
      }
    }

    const avatarUrl = this.storage.getPublicUrl(key);
    await this.organizationsService.updateAvatarUrl(req.user.orgId, avatarUrl);

    return { avatarUrl };
  }

  @Delete('avatar')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({
    action: 'org.avatar_removed',
    resourceType: 'organization',
  })
  async deleteAvatar(@Req() req: AuthenticatedRequest) {
    const org = await this.organizationsService.findById(req.user.orgId);
    if (org?.avatarUrl) {
      const key = this.storage.extractKeyFromUrl(org.avatarUrl);
      if (key) {
        await this.storage.deleteObject(key)
          .catch((error) => log.warn({ error: String(error), key }, 'Failed to delete avatar from storage'));
      }
    }

    await this.organizationsService.updateAvatarUrl(req.user.orgId, null);
    return { success: true };
  }

  @Get('stats')
  @UseGuards(JwtGuard, OrgGuard)
  async getStats(@Req() req: AuthenticatedRequest) {
    return this.organizationsService.getOrgStats(req.user.orgId);
  }

  @Get('deletion-status')
  @UseGuards(JwtGuard, OrgGuard)
  async getDeletionStatus(@Req() req: AuthenticatedRequest) {
    return this.organizationsService.getDeletionStatus(req.user.orgId);
  }

  @Post('delete')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner')
  @Audit({
    action: 'org.deletion_initiated',
    resourceType: 'organization',
  })
  async initiateDelete(
    @Req() req: AuthenticatedRequest,
    @Body() body: { confirmName?: string; reasons?: { slug: string; detail?: string } },
  ) {
    const org = await this.organizationsService.findById(req.user.orgId);
    if (!org) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Organization not found', status: HttpStatus.NOT_FOUND });
    }
    if (!body.confirmName || body.confirmName.toLowerCase() !== org.slug.toLowerCase()) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Confirmation name does not match organization slug',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    const result = await this.organizationsService.initiateOrgDeletion(
      req.user.orgId,
      req.user.userId,
      body.reasons,
    );
    return { ...result, message: 'Organization scheduled for deletion' };
  }

  @SkipDeletionCheck()
  @SkipOrgDeletionCheck()
  @Post('cancel-deletion')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner')
  @Audit({
    action: 'org.deletion_cancelled',
    resourceType: 'organization',
  })
  async cancelDeletion(@Req() req: AuthenticatedRequest) {
    await this.organizationsService.cancelOrgDeletion(req.user.orgId, req.user.userId);
    return { message: 'Organization deletion cancelled' };
  }

  @Get('check-slug')
  @UseGuards(JwtGuard, OrgGuard, SlugCheckThrottleGuard)
  async checkSlug(@Req() req: AuthenticatedRequest, @Query('slug') slug: string) {
    if (!slug || slug.length < 3 || !SLUG_REGEX.test(slug)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invalid slug format', status: HttpStatus.UNPROCESSABLE_ENTITY });
    }

    const available = await this.organizationsService.isSlugAvailable(slug, req.user.orgId);
    return { available };
  }
}
