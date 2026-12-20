import { AsyncLocalStorage } from 'node:async_hooks';
import type { Application } from '@nocobase/app-server/application';
import type { AppHttpMiddleware } from '@nocobase/app-server/router';
import type { MiddlewareHandler } from 'hono';
import type { DatabaseManager } from '@nocobase/db';

type User = { type?: string; id: string };
type Lookup = {
  db: DatabaseManager;
  timeZone: string;
  userId: string;
  result: Promise<unknown>;
};
const reads = new AsyncLocalStorage<Map<symbol, Lookup>>();

// Grant expansion checks every collection separately. Only share the identity
// evidence for one GET, never a decision, policy, session or transaction.
export const readIdentityScope: AppHttpMiddleware<Application> = {
  name: 'read-identity-scope',
  register(router) {
    router.use('*', scopeIdentityReads);
  },
};

export const scopeIdentityReads: MiddlewareHandler = async (context, next) => {
  if (context.req.method !== 'GET' || !context.req.path.includes('/api/'))
    return next();
  const scope = new Map<symbol, Lookup>();
  try {
    return await reads.run(scope, next);
  } finally {
    scope.clear();
  }
};

// The single-company, multi-employment and personnel rules differ. Give each
// resolver its own slot even for the same person.
export function readIdentityOnce<P extends User, R>(
  resolve: (db: DatabaseManager, timeZone: string, principal: P) => Promise<R>,
) {
  const slot = Symbol();
  return (db: DatabaseManager, timeZone: string, principal: P): Promise<R> => {
    const scope = reads.getStore();
    if (!scope || principal.type !== 'user' || !principal.id)
      return resolve(db, timeZone, principal);
    const prev = scope.get(slot);
    if (
      prev &&
      prev.db === db &&
      prev.userId === principal.id &&
      prev.timeZone === timeZone
    )
      return prev.result as Promise<R>;
    const result = resolve(db, timeZone, principal);
    scope.set(slot, { db, timeZone, userId: principal.id, result });
    return result;
  };
}
