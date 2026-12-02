import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

@Injectable()
export class InternalServiceGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<Request>();
    const expected = this.config.get<string>('internal.serviceKey') ?? '';
    if (!expected) {
      throw new UnauthorizedException('Internal service key is not configured');
    }
    const provided = request.header('x-internal-service-key');
    if (!provided || provided !== expected) {
      throw new UnauthorizedException('Invalid internal service key');
    }
    return true;
  }
}
