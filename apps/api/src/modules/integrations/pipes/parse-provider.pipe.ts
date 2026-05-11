import { PipeTransform, HttpStatus } from '@nestjs/common';
import { providerEnum, PROVIDER_DISPLAY_NAMES } from '@tinyops/shared';
import { AppException } from '../../../common/app-exception';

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
