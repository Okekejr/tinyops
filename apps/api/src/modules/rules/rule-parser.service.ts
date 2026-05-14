import { Injectable, HttpStatus } from '@nestjs/common';
import * as yaml from 'js-yaml';
import { ruleSchema, type RuleInput } from '@tinyops/shared';
import type { ZodError, ZodIssue } from 'zod';
import { AppException } from '../../common/app-exception';

export interface ParseResult {
  rules: RuleInput[];
  errors: ParseError[];
}

export interface ParseError {
  index?: number;
  field?: string;
  message: string;
}

@Injectable()
export class RuleParserService {
  parse(yamlString: string): ParseResult {
    let parsed: unknown;
    try {
      parsed = yaml.load(yamlString);
    } catch (e) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid YAML syntax',
        status: HttpStatus.BAD_REQUEST,
        details: { reason: (e as Error).message },
      });
    }

    const rawRules = Array.isArray(parsed) ? parsed : [parsed];
    const validRules: RuleInput[] = [];
    const errors: ParseError[] = [];

    for (let i = 0; i < rawRules.length; i++) {
      const result = ruleSchema.safeParse(rawRules[i]);
      if (result.success) {
        validRules.push(result.data);
      } else {
        errors.push(...this.formatZodErrors(result.error, rawRules.length > 1 ? i : undefined));
      }
    }

    if (errors.length > 0 && validRules.length === 0) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Rule validation failed', status: HttpStatus.BAD_REQUEST, details: { errors } });
    }

    return { rules: validRules, errors };
  }

  parseOne(yamlString: string): RuleInput {
    const { rules, errors } = this.parse(yamlString);
    if (rules.length === 0) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Rule validation failed', status: HttpStatus.BAD_REQUEST, details: { errors } });
    }
    if (rules.length > 1) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Expected a single rule but received multiple. Use batch creation for multiple rules.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    return rules[0];
  }

  private formatZodErrors(error: ZodError, index?: number): ParseError[] {
    return error.issues.map((issue) => ({
      index,
      field: issue.path.join('.'),
      message: issue.message,
    }));
  }
}
