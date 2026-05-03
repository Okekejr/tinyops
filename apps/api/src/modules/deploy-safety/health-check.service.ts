import { Injectable } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { promises as dns } from 'dns';
import { AppException } from '../../common/app-exception';

export interface HealthCheckResult {
  healthy: boolean;
  statusCode: number | null;
  responseTimeMs: number;
  error?: string;
  bodyPreview?: string;
}

const PRIVATE_IP_RANGES = [
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2[0-9]|3[01])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^::1$/,
  /^fd[0-9a-f]{2}:/i,
  /^fe80:/i,
];

function isPrivateIp(ip: string): boolean {
  return PRIVATE_IP_RANGES.some((range) => range.test(ip));
}

@Injectable()
export class HealthCheckService {
  async validateUrl(url: string): Promise<void> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid URL format',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    if (parsed.protocol !== 'https:') {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Health check URL must use HTTPS',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    if (parsed.port && parsed.port !== '443') {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Health check URL must use port 443',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const hostname = parsed.hostname;

    let addresses: string[] = [];
    try {
      const ipv4 = await dns.resolve4(hostname).catch(() => [] as string[]);
      const ipv6 = await dns.resolve6(hostname).catch(() => [] as string[]);
      addresses = [...ipv4, ...ipv6];
    } catch {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Cannot resolve hostname: ${hostname}`,
        status: HttpStatus.BAD_REQUEST,
      });
    }

    if (addresses.length === 0) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Cannot resolve hostname: ${hostname}`,
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const privateAddr = addresses.find(isPrivateIp);
    if (privateAddr) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Health check URL must not point to a private or internal network',
        status: HttpStatus.BAD_REQUEST,
        recoveryHint: 'Health check URLs must be publicly accessible. Internal staging URLs are not supported.',
      });
    }
  }

  async check(url: string, timeoutMs = 10_000): Promise<HealthCheckResult> {
    await this.validateUrl(url);

    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        signal: controller.signal,
        redirect: 'manual',
        headers: { 'User-Agent': 'TinyOps-HealthCheck/1.0' },
      });

      const responseTimeMs = Date.now() - start;

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (location) {
          try {
            await this.validateUrl(location);
          } catch {
            return {
              healthy: false,
              statusCode: res.status,
              responseTimeMs,
              error: 'Redirect target is not allowed (private network or non-HTTPS)',
            };
          }
        }
      }

      let bodyPreview: string | undefined;
      try {
        const text = await res.text();
        bodyPreview = text.slice(0, 200);
      } catch {
        bodyPreview = undefined;
      }

      return {
        healthy: res.status >= 200 && res.status < 300,
        statusCode: res.status,
        responseTimeMs,
        bodyPreview,
      };
    } catch (err) {
      const responseTimeMs = Date.now() - start;
      const isTimeout = err instanceof Error && err.name === 'AbortError';

      return {
        healthy: false,
        statusCode: null,
        responseTimeMs,
        error: isTimeout ? `Health check timed out after ${timeoutMs}ms` : (err instanceof Error ? err.message : String(err)),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
