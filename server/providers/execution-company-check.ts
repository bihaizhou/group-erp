import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseManager } from '@nocobase/db';
import { currentCompanyForUser } from './company-identity.js';

type Principal = { type: string; id: string };
type Lookup = {
  db: DatabaseManager;
  timeZone: string;
  userId: string;
  company: Promise<string | null>;
};
const checks = new AsyncLocalStorage<{ lookup?: Lookup }>();

/** Scope the identity read to one authorize() call, including its collection resolvers. */
export function withExecutionCompanyCheck<T>(authorize: () => Promise<T>) {
  return checks.run({}, authorize);
}

export function executionCompanyForCheck(
  db: DatabaseManager,
  timeZone: string,
  principal: Principal,
) {
  const check = checks.getStore();
  if (!check || principal.type !== 'user' || !principal.id)
    return currentCompanyForUser(db, timeZone, principal);
  const previous = check.lookup;
  if (
    previous &&
    previous.db === db &&
    previous.timeZone === timeZone &&
    previous.userId === principal.id
  )
    return previous.company;
  const company = currentCompanyForUser(db, timeZone, principal);
  check.lookup = { db, timeZone, userId: principal.id, company };
  return company;
}
