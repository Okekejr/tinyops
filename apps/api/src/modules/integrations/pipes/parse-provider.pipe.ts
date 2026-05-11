import { PipeTransform, HttpStatus } from '@nestjs/common';
import { providerEnum } from '@tinyops/shared';
import { AppException } from '../../../common/app-exception';

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  github: 'GitHub',
  vercel: 'Vercel',
  supabase: 'Supabase',
  slack: 'Slack',
  email: 'Email',
};

export class ParseProviderPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    const result = providerEnum.safeParse(value);
    if (result.success) return result.data;

    const supported = providerEnum.options
      .map((p) => PROVIDER_DISPLAY_NAMES[p] ?? p)
      .join(', ');
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `"${value}" is not a supported integration. Supported: ${supported}.`,
      status: HttpStatus.BAD_REQUEST,
      details: { field: 'provider', supported: providerEnum.options },
    });
  }
}
