import { PipeTransform, HttpStatus } from '@nestjs/common';
import { AppException } from '../app-exception';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ParseUuidOr404Pipe implements PipeTransform<string, string> {
  constructor(private readonly resourceName: string = 'Resource') {}

  transform(value: string): string {
    if (UUID_REGEX.test(value)) return value;

    throw new AppException({
      code: 'NOT_FOUND',
      message: `${this.resourceName} not found.`,
      status: HttpStatus.NOT_FOUND,
      recoverable: false,
    });
  }
}
