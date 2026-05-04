import { Controller, Post, Body } from '@nestjs/common';
import { TeamService } from './team.service';
import { undoTransferSchema } from '@tinyops/shared';
import { validate } from '../../common/validate';

@Controller('api/team')
export class TransferUndoController {
  constructor(private readonly teamService: TeamService) {}

  @Post('transfer-undo-info')
  async getUndoInfo(@Body() body: Record<string, unknown>) {
    const { token } = validate(undoTransferSchema, body);
    return this.teamService.getUndoInfo(token);
  }

  @Post('transfer-undo')
  async undoTransfer(@Body() body: Record<string, unknown>) {
    const { token } = validate(undoTransferSchema, body);
    return this.teamService.undoTransfer(token);
  }
}
