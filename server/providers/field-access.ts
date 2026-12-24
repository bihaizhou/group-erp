import { ApiError } from '@nocobase/app-server/router';
import type { DatabaseManager } from '@nocobase/db';
import { fieldCatalog, type FieldCatalogEntry } from './field-catalog.js';

/**
 * Grant ladder: hidden ⊂ visible ⊂ write. `hidden` never leaves the
 * server: the absence of a policy means hidden under the new model.
 */
export type FieldAccess = 'hidden' | 'visible' | 'write';

export interface FieldPolicyView {
  resource: string;
  field: string;
  access: FieldAccess;
}

export interface FieldAccessPrincipal {
  type?: string;
  id?: string;
}

const precedence: Record<FieldAccess, number> = {
  hidden: 0,
  visible: 1,
  write: 2,
};

const asText = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/**
 * Determines whether a permission set's grants touch the business domain of a
 * field-policy resource. Used in legacy (non-ladder) mode so a role that holds
 * an explicit commercial permission set (e.g. `sales-order-operator` with
 * implicit `write`) overrides a restrictive default on a secondary set (e.g.
 * `warehouse-stock-reader` with `hidden` on `execution.document.line.unitPrice`),
 * without letting unrelated sets such as `member` or `materials-reader` defeat
 * price masking for warehouse-only staff.
 */
function parseGrants(
  raw: unknown,
): Array<{ resource?: { type?: string; id?: string } }> {
  let cur = raw;
  for (let i = 0; i < 3; i += 1) {
    if (typeof cur === 'string') {
      try {
        cur = JSON.parse(cur);
      } catch {
        return [];
      }
    } else {
      break;
    }
  }
  return Array.isArray(cur)
    ? (cur as Array<{ resource?: { type?: string; id?: string } }>)
    : [];
}

function setTouchesFieldResource(
  grants: readonly { resource?: { type?: string; id?: string } }[],
  fieldResource: string,
): boolean {
  const domain = fieldResource.split('.')[0] ?? '';
  for (const grant of grants) {
    const rType = grant.resource?.type ?? '';
    const rId = grant.resource?.id ?? '';
    if (!rId) continue;
    if (fieldResource === 'execution.document.line') {
      if (
        rType === 'composite' &&
        (rId === 'sales.orders' ||
          rId === 'procurement.orders' ||
          rId === 'warehouse.documents' ||
          rId === 'warehouse.transfers' ||
          rId === 'warehouse.counts' ||
          rId === 'warehouse.inventory')
      ) {
        return true;
      }
      if (rType === 'settings' && rId === 'finance') return true;
      continue;
    }
    if (
      domain &&
      (rId === domain ||
        rId.startsWith(`${domain}.`) ||
        rId.startsWith(`${domain}-`))
    ) {
      return true;
    }
  }
  return false;
}

const isAccess = (value: unknown): value is FieldAccess =>
  value === 'hidden' || value === 'visible' || value === 'write';

/**
 * Model markers. Every permission set starts out legacy: an absent policy
 * means writable (default allow). The first explicit save of field policies
 * writes a `$default.model` marker row, switching the set to the ladder model
 * where an absent policy means hidden (deny by default). The `$default.legacy`
 * row is written by the migration for pre-existing sets and only pins the
 * editor's initial display; it is removed by the first explicit save.
 */
const SENTINEL_RESOURCE = '$default';
const MODEL_FIELD = 'model';

const catalogCache = new WeakMap<
  DatabaseManager,
  Promise<FieldCatalogEntry[]>
>();
const catalogFor = (
  database: DatabaseManager,
): Promise<FieldCatalogEntry[]> => {
  let cached = catalogCache.get(database);
  if (!cached) {
    cached = fieldCatalog(database);
    catalogCache.set(database, cached);
  }
  return cached;
};

/**
 * Effective field access for one account: every policy that belongs to one of
 * its permission sets, merged most-permissive-wins. Fields without a policy
 * stay writable (default allow) unless at least one of the account's sets has
 * switched to the ladder model, in which case every catalog field without a
 * policy becomes hidden (deny by default).
 */
export async function fieldPoliciesFor(
  database: DatabaseManager,
  principal: FieldAccessPrincipal,
): Promise<FieldPolicyView[]> {
  return fieldPoliciesForSets(
    database,
    await fieldPermissionSetsFor(database, principal),
  );
}

/** A snapshot for one field-policy decision, never shared across requests. */
export async function fieldPermissionSetsFor(
  database: DatabaseManager,
  principal: FieldAccessPrincipal,
): Promise<ReadonlySet<string>> {
  if (principal.type !== 'user' || !principal.id) return new Set();
  const userId = principal.id;
  const assignments = await database
    .repository('authorizationPermissionSetAssignments')
    .findMany({
      filter: (filter) =>
        filter.and([
          filter.string('subjectType').eq('user'),
          filter.string('subjectId').eq(userId),
        ]),
      limit: 200,
    });
  const sets = new Set(
    assignments.map((row) => asText(row.permissionSetKey)).filter(Boolean),
  );
  sets.delete('');
  return sets;
}

export async function fieldPoliciesForSets(
  database: DatabaseManager,
  sets: ReadonlySet<string>,
): Promise<FieldPolicyView[]> {
  if (!sets.size || sets.has('root')) return [];
  const policies = await database.repository('appFieldPolicies').findMany({
    filter: (filter) =>
      filter.or(
        [...sets].map((key) => filter.string('permissionSetKey').eq(key)),
      ),
    limit: 2000,
  });
  let ladderModel = false;
  const merged = new Map<string, FieldPolicyView>();
  const restrictedBySet = new Map<string, Set<string>>();
  for (const row of policies) {
    const access = row.access;
    if (!isAccess(access)) continue;
    const resource = asText(row.resource);
    const field = asText(row.field);
    if (!resource || !field) continue;
    if (resource === SENTINEL_RESOURCE) {
      if (field === MODEL_FIELD) {
        ladderModel = true;
      }
      continue;
    }
    const key = `${resource}.${field}`;
    const setKey = asText(row.permissionSetKey);
    if (setKey && access !== 'write') {
      const restricted = restrictedBySet.get(setKey) ?? new Set<string>();
      restricted.add(key);
      restrictedBySet.set(setKey, restricted);
    }
    const current = merged.get(key);
    if (!current || precedence[access] > precedence[current.access]) {
      merged.set(key, { resource, field, access });
    }
  }
  if (!ladderModel) {
    const businessSets = [...sets].filter((k) => k !== 'member');
    const restrictedKeys = [...merged.entries()].filter(
      ([, view]) => view.access !== 'write',
    );
    if (businessSets.length > 1 && restrictedKeys.length > 0) {
      const setRows = await database
        .repository('authorizationPermissionSets')
        .findMany({
          filter: (filter) =>
            filter.or(businessSets.map((key) => filter.string('key').eq(key))),
          limit: businessSets.length,
        })
        .catch(() => [] as Record<string, unknown>[]);
      const grantsBySet = new Map<
        string,
        Array<{ resource?: { type?: string; id?: string } }>
      >();
      for (const row of setRows) {
        const k = asText(row.key);
        if (k) grantsBySet.set(k, parseGrants(row.grants));
      }
      for (const [key, view] of restrictedKeys) {
        const hasUnrestrictedGrantingSet = businessSets.some((setKey) => {
          if (restrictedBySet.get(setKey)?.has(key)) return false;
          const grants = grantsBySet.get(setKey);
          return Boolean(
            grants && setTouchesFieldResource(grants, view.resource),
          );
        });
        if (hasUnrestrictedGrantingSet) {
          merged.set(key, { ...view, access: 'write' });
        }
      }
    }
    return [...merged.values()];
  }
  // Ladder model: every catalog field is hidden unless explicitly granted.
  const catalog = await catalogFor(database);
  for (const entry of catalog) {
    for (const item of entry.fields) {
      const key = `${entry.resource}.${item.field}`;
      if (!merged.has(key)) {
        merged.set(key, {
          resource: entry.resource,
          field: item.field,
          access: 'hidden',
        });
      }
    }
  }
  return [...merged.values()];
}

export function accessFor(
  policies: readonly FieldPolicyView[],
  resource: string,
  field: string,
): FieldAccess {
  const found = policies.find(
    (policy) => policy.resource === resource && policy.field === field,
  );
  return found?.access ?? 'write';
}

/**
 * Drop hidden fields from rows before they leave the server. Callers pass the
 * resource id the rows belong to; other policies (readonly/write) do not
 * change a read response.
 */
export function redactRows<T extends Record<string, unknown>>(
  rows: readonly T[],
  policies: readonly FieldPolicyView[],
  resource: string,
): T[] {
  const hidden = new Set(
    policies
      .filter((policy) => policy.resource === resource)
      .filter((policy) => policy.access === 'hidden')
      .map((policy) => policy.field),
  );
  if (!hidden.size) return [...rows];
  return rows.map((row) => {
    const copy = { ...row };
    // Rows may mirror a hidden field inside their `data` JSON column
    // (profiles store `grade` both as a column and as data.grade). Delete the
    // same-named nested key too, leaving the rest of `data` untouched. Only
    // plain objects qualify; strings, arrays and dates are left alone.
    const data = (copy as Record<string, unknown>).data;
    const nested =
      data !== null &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      (Object.getPrototypeOf(data) === Object.prototype ||
        Object.getPrototypeOf(data) === null)
        ? (data as Record<string, unknown>)
        : null;
    let redactedData: Record<string, unknown> | null = null;
    for (const field of hidden) {
      delete copy[field];
      if (nested && Object.hasOwn(nested, field)) {
        redactedData ??= { ...nested };
        delete redactedData[field];
      }
    }
    if (redactedData) (copy as Record<string, unknown>).data = redactedData;
    return copy;
  });
}

/** Same rule for a single record; returns the record unchanged when visible. */
export function redactRecord<T extends Record<string, unknown>>(
  row: T,
  policies: readonly FieldPolicyView[],
  resource: string,
): T {
  return redactRows([row], policies, resource)[0];
}

/**
 * Reject writes to fields the caller may not change. Routes call this with the
 * fields actually present in a patch so an update cannot smuggle a read-only
 * column past the UI.
 */
export function assertFieldsWritable(
  policies: readonly FieldPolicyView[],
  resource: string,
  fields: Iterable<string>,
): void {
  for (const field of fields) {
    if (accessFor(policies, resource, field) === 'write') continue;
    throw new ApiError({
      status: 'PERMISSION_DENIED',
      domain: 'authorization',
      reason: 'FIELD_NOT_WRITABLE',
      message: `Field ${field} is not writable for this account`,
    });
  }
}
