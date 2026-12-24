import type { DatabaseConnection } from '@nocobase/db';
import { materialIdFilter } from './material-filters.js';
import { symbols } from './sales-futures.js';

const text = (v: unknown) => (typeof v === 'string' ? v : '');

// Only the reserved product tag participates in pricing. Read internal IDs
// here; the caller still applies the material/company policy to returned rows.
export async function productIndex(c: DatabaseConnection) {
  const names = new Set<string>(),
    skus = new Set<string>();
  const tag = await c
    .repository('materialTags')
    .findOne({ filter: { code: 'ERP_PRODUCT', status: 'active' } });
  if (tag) {
    for (let offset = 0; ; offset += 500) {
      const rows = await c.repository('materialTagLinks').findMany({
        filter: { tagId: text(tag.id), status: 'active' },
        select: (s) => s.fields('targetKind', 'targetId', 'id'),
        limit: 500,
        offset,
        sort: (s) => s.field('id').asc(),
      });
      for (const link of rows)
        (link.targetKind === 'names' ? names : skus).add(text(link.targetId));
      if (rows.length < 500) break;
    }
  }
  const defaults = new Map<string, string>();
  const ids = [...names];
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await c.repository('materialNames').findMany({
      filter: (f) => materialIdFilter(f, 'id', ids.slice(i, i + 100)),
      select: (s) => s.fields('id', 'futuresSymbol'),
      limit: 100,
    });
    for (const row of rows)
      if (row.futuresSymbol)
        defaults.set(text(row.id), text(row.futuresSymbol));
  }
  function describe(kind: string, row: Record<string, unknown>) {
    const standard = kind === 'names';
    const name = text(standard ? row.id : row.materialNameId);
    const fromName = names.has(name);
    if (!fromName && (standard || !skus.has(text(row.id)))) return undefined;
    if (!standard && row.managementMode !== 'stock') return undefined;
    const parent = standard ? null : (defaults.get(name) ?? null);
    const value = text(row.futuresSymbol ?? (standard ? 'NONE' : 'INHERIT'));
    const selected = value === 'INHERIT' ? parent : value;
    const effective = symbols.find((s) => s === selected) ?? null;
    return { value, parent, effective, fromName };
  }
  return { names, skus, describe };
}

export async function productFutures(
  c: DatabaseConnection,
  index?: Awaited<ReturnType<typeof productIndex>>,
) {
  const products = index ?? (await productIndex(c));
  const result = new Map<
    string,
    {
      skuId: string;
      symbol: string | null;
      conflict: boolean;
    }
  >();
  for (const [key, ids] of [
    ['id', [...products.skus]],
    ['materialNameId', [...products.names]],
  ] as const) {
    for (let i = 0; i < ids.length; i += 100) {
      for (let offset = 0; ; offset += 500) {
        const rows = await c.repository('materialSkus').findMany({
          filter: (f) => materialIdFilter(f, key, ids.slice(i, i + 100)),
          select: (s) =>
            s.fields('id', 'materialNameId', 'managementMode', 'futuresSymbol'),
          sort: (s) => s.field('id').asc(),
          limit: 500,
          offset,
        });
        for (const row of rows) {
          const detail = products.describe('skus', row);
          if (detail)
            result.set(text(row.id), {
              skuId: text(row.id),
              symbol: detail.effective,
              conflict: detail.value === 'CONFLICT',
            });
        }
        if (rows.length < 500) break;
      }
    }
  }
  return result;
}
