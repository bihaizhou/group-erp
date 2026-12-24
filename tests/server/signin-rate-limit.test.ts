import type { Application } from '@nocobase/app-server/application';
import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import {
  CLIENT_ADDRESS_HEADER,
  securityAndRateLimitMiddleware,
} from '../../server/providers/security-middleware.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// Exercise Hono dispatch and Node transport bindings without processing real credentials.
async function setup(max = 15) {
  vi.stubEnv('RATE_LIMIT_ENABLED', 'true');
  vi.stubEnv('AUTH_RATE_LIMIT_MAX', String(max));
  vi.stubEnv('AUTH_RATE_LIMIT_WINDOW_MS', '300000');
  vi.stubEnv('API_RATE_LIMIT_MAX', '1');
  const router = new Hono();
  await securityAndRateLimitMiddleware.register(router, {} as Application);
  const seen: Array<string | undefined> = [];
  router.post('*', async (c) => {
    seen.push(c.req.header(CLIENT_ADDRESS_HEADER));
    const body = await c.req.json<{ result: number }>();
    if (body.result === 429) c.header('X-Retry-After', '6');
    return c.json(
      { ok: body.result === 200 },
      body.result as 200 | 401 | 429 | 500,
    );
  });
  function post(
    name: string,
    result = 200,
    peer: string | undefined = '192.0.2.10',
    endpoint = 'auth/sign-in/username',
  ) {
    const field = endpoint.endsWith('/email') ? 'email' : 'username';
    return router.request(
      '/main/api/' + endpoint,
      {
        method: 'POST',
        headers: {
          origin: 'http://localhost',
          'content-type': 'application/json',
          'x-forwarded-for': '192.0.2.77',
          'x-real-ip': '192.0.2.88',
          [CLIENT_ADDRESS_HEADER]: '192.0.2.99',
        },
        body: JSON.stringify({ [field]: name, result }),
      },
      peer ? { incoming: { socket: { remoteAddress: peer } } } : {},
    );
  }
  return { post, seen };
}

it('admits 33 normal office logins in parallel without spending the failure budget', async () => {
  const { post, seen } = await setup();
  const batch = await Promise.all(
    Array.from({ length: 33 }, (_, i) => post('office-' + i)),
  );
  expect(batch.every(({ status }) => status === 200)).toBe(true);
  expect(seen).toEqual(Array<string>(33).fill('192.0.2.10'));
});

it('never admits excess concurrent failures and isolates real peers behind identical headers', async () => {
  const { post, seen } = await setup(2);
  const batch = await Promise.all(
    Array.from({ length: 6 }, (_, i) => post('office-' + i, 401)),
  );
  expect(batch.filter(({ status }) => status === 401)).toHaveLength(2);
  expect(batch.filter(({ status }) => status === 429)).toHaveLength(4);
  expect(seen).toHaveLength(2);
  const blocked = await post('other', 200);
  expect(blocked.status).toBe(429);
  expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
  expect(blocked.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect((await post('other', 200, '192.0.2.11')).status).toBe(200);
});

it.each(['email', 'username'])(
  'limits normalized %s failures across peers and recovers after ten seconds',
  async (method) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { post } = await setup();
    const endpoint = 'auth/sign-in/' + method;
    const name = method === 'email' ? 'staff@example.test' : 'staff';
    for (const variant of [name, name.toUpperCase(), ' ' + name + ' ']) {
      expect((await post(variant, 401, '192.0.2.1', endpoint)).status).toBe(
        401,
      );
    }
    const blocked = await post(name, 200, '192.0.2.2', endpoint);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('10');
    expect((await post('other', 200, '192.0.2.1', endpoint)).status).toBe(200);
    vi.setSystemTime(Date.now() + 10_000);
    expect((await post(name, 200, '192.0.2.2', endpoint)).status).toBe(200);
  },
);

it('keeps earlier failures after successful logins, ignores service errors and respects expiry', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { post } = await setup(2);
  expect((await post('one', 401)).status).toBe(401);
  expect((await post('two', 200)).status).toBe(200);
  expect((await post('two', 500)).status).toBe(500);
  expect((await post('two', 429)).headers.get('Retry-After')).toBe('6');
  expect((await post('three', 401)).status).toBe(401);
  expect((await post('four')).status).toBe(429);
  vi.setSystemTime(Date.now() + 300_000);
  expect((await post('four')).status).toBe(200);
});

it('rejects oversized credentials and fails closed without a transport peer', async () => {
  const { post, seen } = await setup(1);
  expect((await post('x'.repeat(20_000))).status).toBe(413);
  expect((await post('first', 401, '')).status).toBe(401);
  expect((await post('next', 200, '')).status).toBe(429);
  expect(seen).toEqual([undefined]);
});

it('retains a separate mutation limit per transport peer', async () => {
  const { post } = await setup();
  expect((await post('one', 200, '192.0.2.1', 'orders')).status).toBe(200);
  expect((await post('two', 200, '192.0.2.1', 'orders')).status).toBe(429);
  expect((await post('three', 200, '192.0.2.2', 'orders')).status).toBe(200);
  expect((await post('four', 200, '192.0.2.1')).status).toBe(200);
});
