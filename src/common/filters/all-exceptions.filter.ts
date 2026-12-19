import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import { currentRequestId } from '../request-context';
import { TelemetryService } from '../telemetry/telemetry.service';
import { captureException, setTelemetryUser } from '../../telemetry/telemetry';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly telemetry: TelemetryService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const startedAt = (request as any)?._requestStartedAt;
    const durationMs = typeof startedAt === 'number' ? Date.now() - startedAt : undefined;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errorName = 'InternalServerError';
    let code: string | undefined;
    let details: Record<string, unknown> | undefined;
    let originalResponse: Record<string, unknown> | string | undefined;

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      errorName = 'PrismaClientKnownRequestError';
      code = exception.code;
      const mapped = this.mapPrismaError(exception);
      status = mapped.status;
      message = mapped.message;
      if (status >= 500) {
        this.logger.error(`${exception.code}: ${exception.message}`);
      }
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      errorName = 'PrismaClientValidationError';
      status = HttpStatus.BAD_REQUEST;
      message = 'Invalid database query/request';
    } else if (exception instanceof HttpException) {
      errorName = exception.name;
      status = exception.getStatus();
      const res = exception.getResponse();
      originalResponse = res as Record<string, unknown> | string;
      if (typeof res === 'string') {
        message = res;
      } else if (res && typeof res === 'object') {
        const body = res as Record<string, unknown>;
        const msg = body.message;
        message = Array.isArray(msg) ? msg.join(', ') : String(msg || exception.message || message);
        if (body.error && typeof body.error === 'string') errorName = body.error;
        details = { response: body };
      } else {
        message = exception.message || message;
      }
    } else if (exception instanceof Error) {
      errorName = exception.name || errorName;
      message = exception.message || message;
      code = (exception as any).code;
      // Preserve explicit statusCode on generic errors when present.
      const maybeStatus = (exception as any).statusCode ?? (exception as any).status;
      if (typeof maybeStatus === 'number' && maybeStatus >= 400 && maybeStatus <= 599) {
        status = maybeStatus;
      }
    } else {
      message = typeof exception === 'string' ? exception : message;
    }

    const requestId = currentRequestId() || (request.headers?.['x-request-id'] as string | undefined);
    const path = request.originalUrl || request.url || 'unknown';
    const method = request.method || 'UNKNOWN';
    const userId = (request as any)?.user?.id || (request as any)?.user?.sub;
    const ip = (request.headers?.['x-forwarded-for'] as string)?.split(',')[0]?.trim() || request.ip;
    const userAgent = request.headers?.['user-agent'];

    const isServerError = status >= 500;
    const stack = exception instanceof Error ? exception.stack : undefined;

    // Record/report API failures (4xx/5xx) with strong context.
    if (status >= 400) {
      this.telemetry.recordError({
        request_id: requestId,
        method,
        path,
        status_code: status,
        duration_ms: durationMs,
        error_name: errorName,
        message,
        code,
        stack,
        user_id: userId ? String(userId) : undefined,
        ip,
        user_agent: typeof userAgent === 'string' ? userAgent : undefined,
        details,
      });
    }

    if (isServerError && !(exception instanceof Prisma.PrismaClientKnownRequestError)) {
      // Ensure stack is visible in platform logs even if telemetry logger formatting changes.
      this.logger.error(
        `[${requestId || 'no-request-id'}] ${method} ${path} -> ${status} ${errorName}: ${message}`,
        stack,
      );
    }

    // Ship 5xx failures to Sentry/GlitchTip and the active OTel span with
    // enough context to reproduce them from the dashboard.
    if (isServerError) {
      setTelemetryUser(userId ? { id: String(userId) } : null);
      captureException(exception, {
        request_id: requestId,
        method,
        path,
        status,
        error_name: errorName,
        code,
        user_id: userId ? String(userId) : undefined,
      });
    }

    // Preserve the original Nest/HttpException body (message can be an array
    // for validation errors) and only add request metadata. This keeps the
    // existing API error contract intact for clients.
    const originalBody =
      originalResponse && typeof originalResponse === 'object' ? originalResponse : undefined;
    const payload: Record<string, unknown> = {
      ...(originalBody ?? {}),
      statusCode: status,
      error:
        (typeof originalBody?.error === 'string' ? originalBody.error : undefined) ??
        HttpStatus[status] ??
        (status >= 500 ? 'Internal Server Error' : 'Error'),
      message:
        originalBody?.message !== undefined
          ? originalBody.message
          : typeof originalResponse === 'string'
            ? originalResponse
            : message,
      path,
      timestamp: new Date().toISOString(),
      request_id: requestId,
    };
    if (code) payload.code = code;

    // Never leak stack traces to clients.
    response.status(status).json(payload);
  }

  private mapPrismaError(exception: Prisma.PrismaClientKnownRequestError): { status: number; message: string } {
    switch (exception.code) {
      case 'P2002': {
        const target = (exception.meta?.target as string[] | undefined)?.join(', ');
        return {
          status: HttpStatus.CONFLICT,
          message: target ? `A record with this ${target} already exists` : 'Record already exists',
        };
      }
      case 'P2025':
        return { status: HttpStatus.NOT_FOUND, message: 'Record not found' };
      case 'P2003':
        return { status: HttpStatus.BAD_REQUEST, message: 'Related record does not exist' };
      case 'P2014':
        return { status: HttpStatus.BAD_REQUEST, message: 'This change would break a required relation' };
      default:
        return { status: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Database error' };
    }
  }
}
