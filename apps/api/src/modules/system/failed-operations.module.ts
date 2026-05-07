import { Module, Global } from '@nestjs/common';
import { FailedOperationsService } from './failed-operations.service';

@Global()
@Module({
  providers: [FailedOperationsService],
  exports: [FailedOperationsService],
})
export class FailedOperationsModule {}
