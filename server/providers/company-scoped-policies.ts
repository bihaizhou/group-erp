import type {
  DatabaseManager,
  FilterBuilder,
  RepositoryPolicy,
} from '@nocobase/db';
import {
  executionColumns,
  executionCompanyCollections,
} from './execution-resources.js';
import type { MaterialPolicies } from './material-service.js';
import type { WarehouseAccess } from './warehouse-service.js';

const RELATION_TYPES = new Set([
  'belongsTo',
  'hasOne',
  'hasMany',
  'belongsToMany',
]);

const COMPANY_TABLES = new Set<string>([
  ...executionCompanyCollections,
  'salesReceivables',
  'salesPayments',
  'salesPriceLists',
]);

const REFERENCE_TABLES = [
  'materialAttributeTemplates',
  'materialSkus',
  'materialNames',
  'measureUnits',
  'materialUnitRules',
  'materialReferences',
  'materialTags',
  'materialTagLinks',
  'orgPositions',
  'orgRegions',
  'businessPartners',
  'partnerRolePolicies',
  'partnerRegionScopes',
  'partnerCompanyScopes',
  'salesReceivables',
  'salesPayments',
  'salesPriceLists',
] as const;

const scopeFor = (table: string, subjectId: string) => (f: FilterBuilder) =>
  f.string(table === 'orgSubjects' ? 'id' : 'subjectId').eq(subjectId);

/**
 * Builds a strict company-scoped MaterialPolicies map using live collection
 * field metadata for controlled cross-module handoffs (production -> warehouse
 * draft creation in own company; finance -> sales receivables SoD access).
 */
export async function companyScopedExecutionPolicies(
  database: DatabaseManager,
  subjectId: string | null,
  writable: boolean,
): Promise<MaterialPolicies> {
  const tables = new Set<string>([
    ...Object.keys(executionColumns),
    ...executionCompanyCollections,
    ...REFERENCE_TABLES,
  ]);
  const policies: MaterialPolicies = {};
  const collections = database.collections();
  for (const table of tables) {
    const isCompanyScoped = COMPANY_TABLES.has(table);
    const scope =
      isCompanyScoped && subjectId ? scopeFor(table, subjectId) : undefined;
    if (!scope) {
      policies[table] = {
        read: true,
        create: writable,
        update: writable,
        delete: false,
      };
      continue;
    }
    const meta = await collections.get(table);
    const fields = (meta?.fields ?? [])
      .filter((f) => !RELATION_TYPES.has(String(f.type ?? '')))
      .map((f) => String(f.name));
    const fieldList = fields.length ? fields : (executionColumns[table] ?? []);
    const rule: RepositoryPolicy = {
      read: { scope, fields: fieldList },
      create: writable ? { scope, fields: fieldList } : false,
      update: writable ? { scope, fields: fieldList } : false,
      delete: false,
    };
    policies[table] = rule;
  }
  return policies;
}

/**
 * Builds a WarehouseAccess scoped strictly to one verified company for creating
 * a draft `productionReceipt` or `productionIssue` document. Never grants post
 * or cross-company access.
 */
export async function companyScopedWarehouseDraftAccess(
  database: DatabaseManager,
  subjectId: string,
  kind: 'productionReceipt' | 'productionIssue',
): Promise<WarehouseAccess> {
  const policies = await companyScopedExecutionPolicies(
    database,
    subjectId,
    true,
  );
  return {
    policies,
    types: { [kind]: policies },
  };
}
