import type { Request } from 'express';

/** First X-Forwarded-For hop, else Express `req.ip`. Truncated to 80 chars. */
export function clientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 80);
  }
  return (req.ip || 'unknown').slice(0, 80);
}
