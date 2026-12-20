import type { DatabaseManager } from '@nocobase/db';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import {
  readIdentityOnce,
  scopeIdentityReads,
} from '../../server/providers/read-identity-scope.js';

const db = {} as DatabaseManager;
const user = { type: 'user', id: 'a' };
const zone = 'Asia/Shanghai';
function request(
  check: () => Promise<void>,
  method = 'GET',
  path = '/main/api/authorization/permissions',
) {
  const app = new Hono();
  app.use('*', scopeIdentityReads);
  app.all('*', async (c) => {
    await check();
    return c.text('ok');
  });
  return app.request(path, { method });
}
it('shares one pending lookup per identity rule in each read and observes changes on the next request', async () => {
  const lookup = vi.fn(async () => 'first');
  const one = readIdentityOnce(lookup);
  const many = readIdentityOnce(lookup);
  const calls = async () => {
    const results = await Promise.all(
      Array.from({ length: 1609 }, () => one(db, zone, user)),
    );
    expect(new Set(results)).toEqual(new Set(['first']));
    expect(await many(db, zone, user)).toBe('first');
  };
  const r = await Promise.all([request(calls), request(calls)]);
  expect(r.map((x) => x.status)).toEqual([200, 200]);
  expect(lookup).toHaveBeenCalledTimes(4);
  lookup.mockResolvedValue('next');
  expect(
    (
      await request(async () => {
        expect(await one(db, zone, user)).toBe('next');
      })
    ).status,
  ).toBe(200);
  expect(lookup).toHaveBeenCalledTimes(5);
});
it('does not share different users, time zones, database handles or non-user identities', async () => {
  const lookup = vi.fn(async () => null),
    read = readIdentityOnce(lookup);
  const r = await request(async () => {
    await read(db, zone, user);
    await read(db, zone, { ...user });
    await read(db, zone, { ...user, id: 'b' });
    await read(db, 'UTC', { ...user, id: 'b' });
    await read({} as DatabaseManager, 'UTC', { ...user, id: 'b' });
    for (let i = 0; i < 2; i++) await read(db, zone, { type: 'team', id: 'a' });
  });
  expect(r.status).toBe(200);
  expect(lookup).toHaveBeenCalledTimes(6);
});
it('never shares across mutations or outside API reads and retries failures on a later request', async () => {
  const lookup = vi.fn(async () => 'ok');
  const read = readIdentityOnce(lookup);
  const go = async () => {
    await read(db, zone, user);
    await read(db, zone, user);
  };
  await request(go, 'POST');
  await request(go, 'PATCH');
  await request(go, 'GET', '/main/');
  await go();
  expect(lookup).toHaveBeenCalledTimes(8);
  lookup.mockRejectedValueOnce(new Error('temporarily unavailable'));
  const r = await request(async () => {
    await expect(read(db, zone, user)).rejects.toThrow(
      'temporarily unavailable',
    );
    await expect(read(db, zone, user)).rejects.toThrow(
      'temporarily unavailable',
    );
  });
  expect(r.status).toBe(200);
  expect((await request(go)).status).toBe(200);
  expect(lookup).toHaveBeenCalledTimes(10);
});
