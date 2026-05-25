import { Controller, Get, Post, Body, UseGuards, Req, Query, HttpStatus } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { Public } from '../auth/decorators/public.decorator';
import { SkipDeletionCheck } from '../auth/decorators/skip-deletion-check.decorator';
import { AccountService } from './account.service';
import { AppException } from '../../common/app-exception';
import { AccountDeletionThrottleGuard } from '../../common/guards/account-deletion-throttle.guard';

@Controller('api/auth/account')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Post('complete-onboarding')
  @UseGuards(JwtGuard)
  async completeOnboarding(@Req() req: AuthenticatedRequest) {
    await this.accountService.markOnboardingComplete(req.user.userId);
    return { success: true };
  }

  @Get('deletion-status')
  @UseGuards(JwtGuard)
  async getDeletionStatus(@Req() req: AuthenticatedRequest) {
    return this.accountService.getAccountDeletionStatus(req.user.userId);
  }

  @Post('request-deletion')
  @UseGuards(JwtGuard)
  async requestDeletion(
    @Req() req: AuthenticatedRequest,
    @Body() body: { reasons?: { slug: string; detail?: string } },
  ) {
    return this.accountService.requestAccountDeletion(req.user.userId, body.reasons);
  }

  @Public()
  @Post('confirm-deletion')
  @UseGuards(AccountDeletionThrottleGuard)
  async confirmDeletion(@Body() body: { token?: string }) {
    const rawToken = body.token;
    if (!rawToken || !/^[a-f0-9]{64}$/i.test(rawToken)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'This confirmation link is invalid. Please start the account deletion process again from Settings.',
        status: HttpStatus.BAD_REQUEST,
        recoverable: true,
      });
    }
    const normalizedToken = rawToken.toLowerCase();
    return this.accountService.confirmAccountDeletion(normalizedToken);
  }

  @SkipDeletionCheck()
  @Post('cancel-deletion')
  @UseGuards(JwtGuard)
  async cancelDeletion(@Req() req: AuthenticatedRequest) {
    await this.accountService.cancelAccountDeletion(req.user.userId);
    return { message: 'Account deletion cancelled' };
  }

  @SkipDeletionCheck()
  @Post('resend-deletion-email')
  @UseGuards(JwtGuard, AccountDeletionThrottleGuard)
  async resendDeletionEmail(@Req() req: AuthenticatedRequest) {
    return this.accountService.resendDeletionEmail(req.user.userId);
  }

  @Get('security-events')
  @UseGuards(JwtGuard)
  async getSecurityEvents(
    @Req() req: AuthenticatedRequest,
    @Query('limit') limitParam?: string,
    @Query('before') beforeParam?: string,
    @Query('period') period?: string,
  ) {
    const limit = Math.min(Math.max(Number(limitParam) || 20, 1), 50);
    let before: Date | undefined;
    if (beforeParam) {
      const parsed = new Date(beforeParam);
      if (isNaN(parsed.getTime())) {
        throw new AppException({
          code: 'VALIDATION_FAILED',
          message: 'The date provided could not be understood. Use a format like 2026-01-15 or 2026-01-15T00:00:00Z.',
          status: HttpStatus.BAD_REQUEST,
          details: { field: 'before', value: beforeParam },
          recoveryHint: 'Try refreshing the page. If the problem persists, clear your browser URL and reload.',
        });
      }
      before = parsed;
    }
    return this.accountService.getSecurityEvents(
      req.user.userId,
      req.user.orgId,
      { limit, before, period },
    );
  }
}
