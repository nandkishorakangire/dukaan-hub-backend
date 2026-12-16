import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { getClientIp, IpBlocklistService } from './ip-blocklist.service';

/**
 * Rejects requests from blocklisted IPs (runtime-controllable from the
 * monitor Security/Activity screen). Registered after the activity-audit
 * middleware so blocked attempts are still recorded in audit_logs.
 * Monitor-operator paths are never blocked (prevents lock-out).
 */
@Injectable()
export class IpBlocklistMiddleware implements NestMiddleware {
  constructor(private readonly blocklist: IpBlocklistService) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const path = (req.originalUrl || req.url || '').split('?')[0];
    const inScope = path.startsWith('/api/') || path.startsWith('/webhooks/') || path.startsWith('/internal/');
    const isMonitorPath = path.includes('/monitor/') || path.endsWith('/monitor');
    if (!inScope || isMonitorPath) {
      next();
      return;
    }

    const ip = getClientIp(req);
    let blocked = false;
    try {
      blocked = await this.blocklist.isBlocked(ip);
    } catch {
      blocked = false;
    }
    if (!blocked) {
      next();
      return;
    }

    res.status(403).json({
      statusCode: 403,
      message: 'Access denied for this IP address',
      error: 'Forbidden',
    });
  }
}
