import { createHash } from 'node:crypto';
import type { Application } from '@nocobase/app-server/application';
import {
  getClientAddress,
  type AppHttpMiddleware,
} from '@nocobase/app-server/router';
import type { Context, Env } from 'hono';
import { bodyLimit } from 'hono/body-limit';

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

  // Remove one reservation, preserving other attempts made in the same millisecond.
  release(key: string, timestamp: number): void {
    const hits = this.hits.get(key);
    if (!hits) return;
    const index = hits.indexOf(timestamp);
    if (index >= 0) hits.splice(index, 1);
    if (hits.length === 0) this.hits.delete(key);
  }
}

const AUTH_SIGNIN_RE =
  /\/api\/auth(?:entication)?\/(?:sign-?in|login|password)/i;
const PASSWORD_SIGNIN_RE = /\/api\/auth\/sign-in\/(email|username)\/?$/i;
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const CLIENT_ADDRESS_HEADER = 'x-erp-client-address';

export function isErpRateLimitEnabled(): boolean {
  const enabled = process.env.RATE_LIMIT_ENABLED;
  return (
    enabled === 'true' ||
    (enabled !== 'false' && process.env.NODE_ENV === 'production')
  );
}

const accountRule = {
  max: 3,
  windowMs: 10_000,
  message: '登录尝试过于频繁，请稍后再试。',
};

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function blocked(
  c: Context,
  rule: RateLimitRule,
  retry: number,
  reason = 'AUTH_RATE_LIMITED',
) {
  c.header('Retry-After', String(retry));
  return c.json(
    {
      error: {
        status: 'RESOURCE_EXHAUSTED',
        code: 429,
        reason,
        message: rule.message,
      },
    },
    429,
  );
}

// Never store a request, password, username or email in the window. Select the
// identifier for the actual login endpoint, ignoring unrelated request fields.
async function accountKey(
  request: Request,
  field: string,
): Promise<string | undefined> {
  const copy = request.clone();
  let value: unknown;
  try {
    if (
      copy.headers
        .get('content-type')
        ?.toLowerCase()
        .startsWith('application/x-www-form-urlencoded')
    ) {
      value = (await copy.formData()).get(field);
    } else {
      const body: unknown = await copy.json();
      if (body && typeof body === 'object')
        value = (body as Record<string, unknown>)[field];
    }
  } catch {
    // Invalid requests still pass through the peer limit and normal validation.
    return undefined;
  }
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return createHash('sha256')
    .update(field)
    .update(':')
    .update(value.trim().toLowerCase())
    .digest('hex');
}

// Reserve before verifying credentials so concurrent failures cannot race the
// limit. A full window with work still in progress can admit more callers as
// successful attempts finish. Keep that wait bounded per peer.
class SignInGate {
  private readonly attempts = new SlidingWindowLimiter();
  private readonly active = new Map<
    string,
    { count: number; queue: Array<() => void> }
  >();

  async acquire(key: string, rule: RateLimitRule) {
    for (;;) {
      const state = this.active.get(key) ?? {
        count: 0,
        queue: new Array<() => void>(),
      };
      const now = Date.now();
      const verdict = this.attempts.check(key, rule, now);
      if (verdict.allowed) {
        state.count++;
        this.active.set(key, state);
        return {
          finish: (failed: boolean) => {
            if (!failed) this.attempts.release(key, now);
            if (--state.count === 0) {
              this.active.delete(key);
              for (const wake of state.queue) wake();
            } else if (!failed) {
              state.queue.shift()?.();
            }
          },
        };
      }
      if (!state.count || state.queue.length >= 32) return verdict;
      await new Promise<void>((resolve) => state.queue.push(resolve));
    }
  }
}

export const securityAndRateLimitMiddleware: AppHttpMiddleware<Application> = {
  name: 'erp-security-rate-limit',
  register(router) {
    const authLimiter = new SlidingWindowLimiter();
    const peers = new SignInGate();
    const accounts = new SignInGate();
    const apiLimiter = new SlidingWindowLimiter();
    const rateLimitActive = isErpRateLimitEnabled();

    const authRule: RateLimitRule = {
      windowMs: positiveInt(process.env.AUTH_RATE_LIMIT_WINDOW_MS, 5 * 60_000),
      max: positiveInt(process.env.AUTH_RATE_LIMIT_MAX, 15),
      message: accountRule.message,
    };
    const apiRule: RateLimitRule = {
      windowMs: positiveInt(process.env.API_RATE_LIMIT_WINDOW_MS, 60_000),
      max: positiveInt(process.env.API_RATE_LIMIT_MAX, 300),
      message: '接口请求过于频繁，请稍后再试。',
    };

    const limitCredentials = bodyLimit({ maxSize: 16 * 1024 });
    router.use('*', async (c: Context<Env, string>, next) => {
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('X-Frame-Options', 'SAMEORIGIN');
      c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
      c.header(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=()',
      );

      const path = c.req.path;
      if (!path.includes('/api/')) return next();

      // This standalone deployment accepts direct connections. Always overwrite
      // the address Better Auth consumes, including when ERP limits are off.
      const peer = getClientAddress(c);
      for (const name of [
        CLIENT_ADDRESS_HEADER,
        'x-forwarded-for',
        'x-real-ip',
      ]) {
        if (peer) c.req.raw.headers.set(name, peer);
        else c.req.raw.headers.delete(name);
      }

      if (
        rateLimitActive &&
        c.req.method === 'POST' &&
        PASSWORD_SIGNIN_RE.test(path)
      ) {
        return limitCredentials(c, next);
      }
      return next();
    });

    if (!rateLimitActive) return;
    router.use('*', async (c: Context, next) => {
      const path = c.req.path;
      if (path.includes('/api/')) {
        const method = c.req.method.toUpperCase();
        const ip = getClientAddress(c) ?? 'unknown';
        const field =
          method === 'POST' &&
          PASSWORD_SIGNIN_RE.exec(path)?.[1]?.toLowerCase();

        if (field) {
          const peerSlot = await peers.acquire(ip, authRule);
          if ('retryAfterSeconds' in peerSlot)
            return blocked(c, authRule, peerSlot.retryAfterSeconds);
          let accountSlot: { finish(failed: boolean): void } | undefined;
          let failed = false;
          try {
            const key = await accountKey(c.req.raw, field);
            if (key) {
              const slot = await accounts.acquire(key, accountRule);
              if ('retryAfterSeconds' in slot)
                return blocked(c, accountRule, slot.retryAfterSeconds);
              accountSlot = slot;
            }
            await next();
            const status = c.res.status;
            failed = status >= 400 && status < 500 && status !== 429;
            if (status === 429 && !c.res.headers.has('Retry-After')) {
              c.header(
                'Retry-After',
                c.res.headers.get('X-Retry-After') ?? '10',
              );
            }
          } finally {
            accountSlot?.finish(failed);
            peerSlot.finish(failed);
          }
          return;
        }

        if (method === 'POST' && AUTH_SIGNIN_RE.test(path)) {
          const verdict = authLimiter.check(`auth:${ip}`, authRule);
          if (!verdict.allowed) {
            return blocked(c, authRule, verdict.retryAfterSeconds);
          }
        } else if (MUTATION_METHODS.has(method)) {
          const verdict = apiLimiter.check(`api:${ip}`, apiRule);
          if (!verdict.allowed) {
            return blocked(
              c,
              apiRule,
              verdict.retryAfterSeconds,
              'API_RATE_LIMITED',
            );
          }
        }
      }

      await next();
    });
  },
};
