import { HttpStatus } from '@nestjs/common';
import type { ZodType, ZodTypeDef } from 'zod';
import { AppException } from './app-exception';

export function validate<Output, Def extends ZodTypeDef, Input>(
  schema: ZodType<Output, Def, Input>,
  data: unknown,
  status: HttpStatus = HttpStatus.BAD_REQUEST,
): Output {
  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_root';
    if (!fields[path]) {
      fields[path] = issue.message;
    }
  }

  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    status,
    details: { fields },
  });
}
