import { Controller, Post, Body, UseGuards } from '@nestjs/common';
import { TeamService } from './team.service';
import { undoTransferSchema } from '@tinyops/shared';
import { validate } from '../../common/validate';
import { Public } from '../auth/decorators/public.decorator';
import { TransferUndoThrottleGuard } from '../../common/guards/transfer-undo-throttle.guard';

@Controller('api/team')
export class TransferUndoController {
  constructor(private readonly teamService: TeamService) {}

  @Public()
  @UseGuards(TransferUndoThrottleGuard)
  @Post('transfer-undo-info')
  async getUndoInfo(@Body() body: Record<string, unknown>) {
    const { token } = validate(undoTransferSchema, body);
    return this.teamService.getUndoInfo(token);
  }

  @Public()
  @UseGuards(TransferUndoThrottleGuard)
  @Post('transfer-undo')
  async undoTransfer(@Body() body: Record<string, unknown>) {
    const { token } = validate(undoTransferSchema, body);
    return this.teamService.undoTransfer(token);
  }
}
