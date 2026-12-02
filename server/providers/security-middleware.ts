import type { Application } from '@nocobase/app-server/application';
import type { AppHttpMiddleware } from '@nocobase/app-server/router';

export interface RateLimitRule {
  windowMs: number;
  max: number;
  message: string;
}

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastPruneAt = Date.now();

  check(
    key: string,
    rule: RateLimitRule,
    now = Date.now(),
  ): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    if (now - this.lastPruneAt > Math.max(rule.windowMs, 60_000)) {
      this.prune(now, rule.windowMs);
      this.lastPruneAt = now;
    }
    const cutoff = now - rule.windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (timestamps.length >= rule.max) {
      const oldest = timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + rule.windowMs - now) / 1000),
      );
      this.hits.set(key, timestamps);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }
    timestamps.push(now);
    this.hits.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, rule.max - timestamps.length),
      retryAfterSeconds: 0,
    };
  }

  prune(now: number, maxWindowMs: number): void {
    const cutoff = now - maxWindowMs;
    for (const [key, timestamps] of this.hits.entries()) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, kept);
      }
    }
  }

  clear(): void {
    this.hits.clear();
  }
}

const AUTH_SIGNIN_RE =
  /\/api\/auth(?:entication)?\/(?:sign-?in|login|password)/i;
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function clientIp(reqHeaders: Headers): string {
  const forwarded = reqHeaders.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return reqHeaders.get('x-real-ip')?.trim() || 'local';
}

export const securityAndRateLimitMiddleware: AppHttpMiddleware<Application> = {
  name: 'erp-security-rate-limit',
  register(router) {
    const authLimiter = new SlidingWindowLimiter();
    const apiLimiter = new SlidingWindowLimiter();
    const envEnabled = process.env.RATE_LIMIT_ENABLED;
    const rateLimitActive =
      envEnabled === 'true' ||
      (envEnabled !== 'false' && process.env.NODE_ENV === 'production');

    const authRule: RateLimitRule = {
      windowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS || 5 * 60_000),
      max: Number(process.env.AUTH_RATE_LIMIT_MAX || 15),
      message: '登录尝试过于频繁，请稍后再试。',
    };
    const apiRule: RateLimitRule = {
      windowMs: Number(process.env.API_RATE_LIMIT_WINDOW_MS || 60_000),
      max: Number(process.env.API_RATE_LIMIT_MAX || 300),
      message: '接口请求过于频繁，请稍后再试。',
    };

    router.use('*', async (c, next) => {
      if (rateLimitActive) {
        const path = c.req.path;
        const method = c.req.method.toUpperCase();
        const ip = clientIp(c.req.raw.headers);

        if (method === 'POST' && AUTH_SIGNIN_RE.test(path)) {
          const verdict = authLimiter.check(`auth:${ip}`, authRule);
          if (!verdict.allowed) {
            c.header('Retry-After', String(verdict.retryAfterSeconds));
            return c.json(
              {
                error: {
                  status: 'RESOURCE_EXHAUSTED',
                  code: 429,
                  reason: 'AUTH_RATE_LIMITED',
                  message: authRule.message,
                },
              },
              429,
            );
          }
        } else if (MUTATION_METHODS.has(method) && path.includes('/api/')) {
          const verdict = apiLimiter.check(`api:${ip}`, apiRule);
          if (!verdict.allowed) {
            c.header('Retry-After', String(verdict.retryAfterSeconds));
            return c.json(
              {
                error: {
                  status: 'RESOURCE_EXHAUSTED',
                  code: 429,
                  reason: 'API_RATE_LIMITED',
                  message: apiRule.message,
                },
              },
              429,
            );
          }
        }
      }

      await next();

      c.header('X-Content-Type-Options', 'nosniff');
      c.header('X-Frame-Options', 'SAMEORIGIN');
      c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
      c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    });
  },
};
