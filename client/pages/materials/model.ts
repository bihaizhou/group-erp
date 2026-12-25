import { warehouseAddressKeys } from '../../../shared/warehouse-address.js';

export const kinds = [
  'requests',
  'names',
  'templates',
  'skus',
  'units',
  'unitRules',
  'references',
  'tags',
  'tagLinks',
  'warehouses',
] as const;
export type Kind = (typeof kinds)[number];
export type Attribute = {
  key: string;
  title: string;
  type: 'text' | 'number' | 'option';
  required: boolean;
  identity: boolean;
  unit?: string;
  options?: string[];
};
export type FuturesInfo = {
  value: string;
  parent?: string | null;
  effective: string | null;
  fromName: boolean;
};
export type Row = {
  stage?: 'match' | 'building' | 'review';
  source?: {
    documentCode: string;
    lineNo: number;
    attempt: number;
    status: string;
    kind: string;
  };
  futuresSymbol?: FuturesInfo;
  product?: boolean;
  id: string;
  name: string;
  code: string;
  status: string;
  version: number;
  lifecycleVersion: number;
  updatedAt: string;
  workflow?: {
    available: { name: string; allowed: boolean }[];
    history: {
      id: string;
      transition: string;
      at?: string;
      actor?: { id: string };
      input?: { reason?: string };
    }[];
  };
  [key: string]: unknown;
};
export type Options = Record<
  string,
  { rows: Row[]; total: number; truncated: boolean }
>;
export type FieldSpec = {
  key: string;
  type?:
    'text' | 'number' | 'decimal' | 'boolean' | 'textarea' | 'select' | 'ref';
  source?: string;
  choices?: string[];
  required?: boolean;
};
export const governed: readonly Kind[] = [
  'skus',
  'unitRules',
  'references',
  'requests',
];
export const large: readonly Kind[] = ['skus', 'templates', 'requests'];
export const fields: Record<Kind, FieldSpec[]> = {
  names: [{ key: 'templateId', type: 'ref', source: 'templates' }],
  templates: [],
  skus: [
    { key: 'materialNameId', type: 'ref', source: 'names', required: true },
    { key: 'baseUnitId', type: 'ref', source: 'units', required: true },
    {
      key: 'managementMode',
      type: 'select',
      choices: ['stock', 'nonStock'],
      required: true,
    },
  ],
  units: [
    {
      key: 'unitType',
      type: 'select',
      choices: ['count', 'mass', 'length', 'area', 'volume', 'package'],
      required: true,
    },
    { key: 'precision', type: 'number', required: true },
  ],
  unitRules: [
    { key: 'skuId', type: 'ref', source: 'skus', required: true },
    { key: 'unitId', type: 'ref', source: 'units', required: true },
    { key: 'numerator', required: true },
    { key: 'denominator', required: true },
    {
      key: 'conversionMode',
      type: 'select',
      choices: ['exact', 'reference'],
      required: true,
    },
    { key: 'variancePercent', type: 'decimal' },
  ],
  references: [
    {
      key: 'sourceType',
      type: 'select',
      choices: ['alias', 'legacyCode'],
      required: true,
    },
    {
      key: 'targetKind',
      type: 'select',
      choices: ['names', 'skus'],
      required: true,
    },
    { key: 'targetId', type: 'ref', required: true },
    { key: 'subjectId', type: 'ref', source: 'orgSubjects' },
  ],
  tags: [
    {
      key: 'appliesTo',
      type: 'select',
      choices: ['names', 'skus', 'both'],
      required: true,
    },
  ],
  tagLinks: [
    {
      key: 'targetKind',
      type: 'select',
      choices: ['names', 'skus'],
      required: true,
    },
    { key: 'tagId', type: 'ref', source: 'tags', required: true },
    { key: 'targetId', type: 'ref', required: true },
  ],
  requests: [
    { key: 'subjectId', type: 'ref', source: 'orgSubjects', required: true },
    { key: 'specification', type: 'textarea', required: true },
    { key: 'proposedUnit' },
    { key: 'usage', type: 'textarea', required: true },
  ],
  warehouses: [
    { key: 'subjectId', type: 'ref', source: 'orgSubjects', required: true },
    { key: 'responsiblePositionId', type: 'ref', source: 'orgPositions' },
    { key: 'capacity', type: 'decimal' },
    { key: 'capacityUnitId', type: 'ref', source: 'units' },
    { key: 'warnPercent', type: 'number' },
    ...warehouseAddressKeys.map((key) => ({ key, type: 'text' as const })),
  ],
};
export function kindFromPath(path: string): Kind {
  const match = path.match(/\/materials\/([^/]+)/)?.[1];
  return (
    kinds.find((kind) => kind === match) ??
    (path.includes('/settings/warehouses') ? 'warehouses' : 'skus')
  );
}
export const pathFor = (kind: Kind) =>
  kind === 'warehouses'
    ? '/functions/warehouse/settings/warehouses'
    : `/functions/warehouse/materials${kind === 'skus' ? '' : `/${kind}`}`;
export const pageId = (kind: Kind | 'history') =>
  kind === 'skus' ? 'warehouse-materials' : `warehouse-material-${kind}`;
export const resourceFor = (kind: Kind) =>
  ({
    names: 'name',
    skus: 'sku',
    templates: 'template',
    units: 'unit',
    unitRules: 'unitRule',
    references: 'reference',
    tags: 'tag',
    tagLinks: 'tagLink',
    requests: 'request',
    warehouses: 'warehouse',
  })[kind];
export const statuses = (kind: Kind) =>
  kind === 'requests'
    ? ['draft', 'pending', 'resolved', 'withdrawn']
    : governed.includes(kind)
      ? ['draft', 'pending', 'active', 'inactive']
      : ['active', 'inactive'];
export const text = (value: unknown) =>
  typeof value === 'string'
    ? value
    : typeof value === 'number'
      ? String(value)
      : '';
export function referenceIds(values: Record<string, unknown>) {
  return [
    ...new Set(
      Object.entries(values)
        .filter(
          ([key, value]) =>
            key.endsWith('Id') &&
            typeof value === 'string' &&
            /^[0-9a-f-]{36}$/i.test(value),
        )
        .map(([, value]) => String(value)),
    ),
  ];
}
export const canEdit = (kind: Kind, row: Row) =>
  !governed.includes(kind) ||
  (row.status === 'draft' && !row.source && !row.sourceLinked) ||
  (row.status === 'active' && kind !== 'requests');
export const actionPermission = (kind: Kind, action: string) =>
  kind === 'requests'
    ? ['return', 'resolve'].includes(action)
      ? 'review'
      : 'update'
    : governed.includes(kind) && action !== 'submit'
      ? 'review'
      : 'update';

export const queues = ['match', 'building', 'review', 'work'];
export function requestQueue(maintain: boolean, review: boolean) {
  return maintain ? (review ? 'work' : 'match') : review ? 'review' : '';
}
export function statusKey(row: Pick<Row, 'source' | 'stage' | 'status'>) {
  if (row.stage) return 'materials.flow.' + row.stage;
  if (row.source && row.source.status !== 'pending')
    return 'materialSources.states.' + row.source.status;
  return 'materials.states.' + row.status;
}
