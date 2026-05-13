import { Module, Global } from '@nestjs/common';
import { FailedOperationsService } from './failed-operations.service';
import { ActiveOperationsService } from './active-operations.service';

@Global()
@Module({
  providers: [FailedOperationsService, ActiveOperationsService],
  exports: [FailedOperationsService, ActiveOperationsService],
})
export class FailedOperationsModule {}
