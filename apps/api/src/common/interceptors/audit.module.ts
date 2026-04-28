import { Module, Global } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditInterceptor } from './audit.interceptor';
import { AuditWriterService } from '../services/audit-writer.service';

@Global()
@Module({
  providers: [
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    AuditWriterService,
  ],
  exports: [AuditWriterService],
})
export class AuditModule {}
