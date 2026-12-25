import type {
  DatabaseConnection,
  DatabaseManager,
  RepositoryRecord,
} from '@nocobase/db';
import { z } from 'zod';
import { ApiError } from '@nocobase/app-server/router';
import { createHmac } from 'node:crypto';
import {
  type Asset,
  type FileKind,
  type PublicationOptions,
  type SalesInvitation,
  publicationTags,
  extension,
  mediaTypes,
  attachmentTypes,
  isVideo,
  fileLimit,
  validMinute,
} from '../../shared/sales-publication.js';
import { readWarehouseAddress } from '../../shared/warehouse-address.js';
import { executionRepo, executionText as str } from './execution-access.js';
import {
  inventoryError as fail,
  stockMicros,
  stockQuantity,
  stockDelta,
} from './inventory-quantity.js';
import { lockStockRow } from './inventory-db.js';
import { decimalText, positiveDecimal } from './material-model.js';
import type { MaterialPolicies } from './material-service.js';
import { catalog } from './product-board.js';

const id = z.string().uuid(),
  positive = decimalText.refine(positiveDecimal);
const money = z
  .string()
  .regex(/^(0|[1-9]\d{0,4})(\.\d{1,2})?$/)
  .refine((v) => Number(v) <= 99999);
export const marketQuery = z.strictObject({ subjectId: id });
export const limitInput = marketQuery.extend({
  warehouseId: id,
  unitId: id,
  capacity: positive,
  warnPercent: z.number().int().min(1).max(100),
  version: z.number().int().nonnegative(),
});
const remoteId = z.number().int().positive().safe();
const fileRef = z.object({
  path: z.string().max(512),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});
export const marketPublish = marketQuery
  .extend({
    requestKey: id,
    warehouseId: id,
    skuId: id,
    quantity: positive,
    method: z.enum(['0', '1', '2']),
    info: z.string().trim().min(1).max(80),
    label: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => v.split(',').every((s) => !!s.trim())),
    media: z.array(fileRef).min(1).max(9),
    attachments: z.array(fileRef).max(9),
    roleId: remoteId,
    companyAddrId: remoteId,
    warehouseRevision: z.number().int().nonnegative().optional(),
    addressMasked: z.boolean(),
    companyMasked: z.boolean(),
    openBidTime: z.string().refine(validMinute),
    minNumber: z.number().int().min(1).max(9999),
    deposit: money,
    invoice: z.enum(['0', '1', '2']),
    tax: z.union([
      z.literal(0),
      z.literal(1),
      z.literal(3),
      z.literal(6),
      z.literal(9),
      z.literal(13),
    ]),
    quoteScope: z.enum(['0', '1', '2']),
    diPrice: money.optional(),
    addPrice: money.optional(),
    quoteNumber: z.number().int().min(1).max(9999).optional(),
  })
  .refine((v) => v.invoice === '2' || v.tax > 0)
  .refine(
    (v) =>
      v.method !== '1' ||
      (Number(v.diPrice) > 0 && Number(v.addPrice) > 0 && !!v.quoteNumber),
  );
export const invitationInput = marketQuery.extend({ id });
export const marketDecision = marketQuery.extend({
  id,
  accept: z.boolean(),
  commentId: z.string().regex(/^\d+$/),
  price: decimalText,
  deadline: z.number().int().positive(),
});
export const optionsInput = marketQuery.extend({
  skuId: id.optional(),
  warehouseId: id.optional(),
  roleId: z.coerce.number().int().positive().safe().optional(),
});
export const uploadQuery = marketQuery.extend({
  roleId: z.coerce.number().int().positive().safe(),
  kind: z.enum(['media', 'attachment']),
});
const addressText = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^<>]+$/);
const optionScope = marketQuery.extend({ roleId: remoteId });
export const optionChange = z.discriminatedUnion('action', [
  optionScope.extend({
    action: z.literal('removeAddress'),
    addressId: remoteId,
  }),
  optionScope.extend({
    action: z.literal('address'),
    province: addressText,
    city: addressText,
    area: addressText,
    street: addressText,
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  optionScope.extend({
    action: z.literal('excludeLabel'),
    label: z.string().trim().min(1).max(100),
  }),
]);
type Row = RepositoryRecord;
type Mode = 'metal' | 'sand' | 'unknown';
const bindingSchema = z.object({
  companyCode: z.string().min(1),
  addressId: remoteId.optional(),
  operators: z.record(z.string(), z.number().int().positive().safe()),
});
function binding(subjectId: string) {
  try {
    const raw = z
      .record(z.string(), z.unknown())
      .parse(JSON.parse(process.env.SALES_QUOTE_BINDINGS ?? '{}'));
    return bindingSchema.parse(raw[subjectId]);
  } catch {
    return null;
  }
}
export function bridgeEnabled() {
  try {
    const url = new URL(process.env.SALES_QUOTE_URL ?? '');
    return (
      !!process.env.SALES_QUOTE_TOKEN &&
      !url.username &&
      !url.password &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
function operator(subjectId: string, actorId: string) {
  const config = binding(subjectId);
  if (!bridgeEnabled() || !config || !Object.hasOwn(config.operators, actorId))
    return fail('MARKET_UNBOUND');
  return { ...config, operatorId: config.operators[actorId] };
}
const snapshotSchema = z
  .object({
    reference: z.string(),
    goodsId: z.string().regex(/^\d+$/),
    status: z.enum([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
    ]),
    method: z.enum(['0', '1', '2']),
    decision: z
      .enum([
        'OPEN',
        'PENDING_ACCEPT',
        'PENDING_REJECT',
        'ACCEPTED',
        'DECLINED',
      ])
      .nullish(),
    deadline: z.number().int().positive().nullish(),
    commentId: z.string().regex(/^\d+$/).nullish(),
    price: decimalText.nullish(),
    buyer: z.string().nullish(),
    buyerCode: z.string().nullish(),
    inviteOpen: z.boolean().optional(),
  })
  .refine(
    (v) =>
      !(v.status === '2' || v.decision === 'OPEN') ||
      (!!v.price && !!v.commentId && Number(v.price) > 0),
  );
type Snapshot = z.infer<typeof snapshotSchema>;
type Payload = ReturnType<typeof makePayload>;
function makePayload(input: z.infer<typeof marketPublish>, actorId: string) {
  const config = operator(input.subjectId, actorId);
  if (Date.parse(input.openBidTime + ':00+08:00') < Date.now() + 600000)
    return fail('MARKET_DEADLINE');
  const openBidTime = input.openBidTime.replace('T', ' ') + ':00';
  return {
    clientRequestId: 'erp-sale-' + input.requestKey,
    onBehalfOfCompanyId: config.companyCode,
    onBehalfOfUserId: config.operatorId,
    companyAddrId: input.companyAddrId,
    inquiryBusinessRoleId: input.roleId,
    addressMasked: input.addressMasked ? '1' : '0',
    companyMasked: input.companyMasked ? '1' : '0',
    tenderDirection: '0',
    pricingMethod: input.method,
    openBidTime,
    range: '0',
    name: input.info,
    info: input.info,
    img: verifiedPaths(input, actorId, 'media'),
    fileUrl: verifiedPaths(input, actorId, 'attachment'),
    label: input.label,
    deposit: input.deposit,
    invoice: input.invoice,
    tax: input.invoice === '2' ? 0 : input.tax,
    quoteScope: input.quoteScope,
    minNumber: input.minNumber,
    ...(input.method === '1'
      ? {
          diPrice: input.diPrice,
          addPrice: input.addPrice,
          quoteNumber: input.quoteNumber,
        }
      : {}),
  };
}

export function capacityView(used: bigint, limit?: Row) {
  if (!limit) return { remaining: null, percent: null, warning: 'unset' };
  const max = stockMicros(str(limit.capacity));
  const warning =
    used > max
      ? 'over'
      : used === max
        ? 'full'
        : used * 100n >= max * BigInt(Number(limit.warnPercent))
          ? 'near'
          : 'ok';
  return {
    remaining: stockDelta(max - used),
    percent: Number((used * 1000n) / max) / 10,
    warning,
  };
}

export function warehouseView(
  warehouse: Row,
  balances: Row[],
  mappings: Row[],
  limit: Row | undefined,
  items: Awaited<ReturnType<typeof catalog>>,
  units: Row[],
) {
  const byProduct = new Map<string, Row[]>();
  const present = balances.filter((b) => {
    if (b.warehouseId !== warehouse.id) return false;
    const skuId = str(b.skuId);
    if (!byProduct.has(skuId)) byProduct.set(skuId, []);
    byProduct.get(skuId)!.push(b);
    return stockMicros(str(b.quantity)) > 0n;
  });
  const dimensions = new Set(present.map((b) => str(b.baseUnitId)));
  const physicalUnitId = dimensions.size === 1 ? [...dimensions][0] : '';
  const unitId = dimensions.size === 0 ? str(limit?.unitId) : physicalUnitId;
  const compatible = !!unitId && unitId === limit?.unitId;
  const used = unitId
    ? present.reduce((sum, b) => sum + stockMicros(str(b.quantity)), 0n)
    : 0n;
  const types = new Map<string, Mode>();
  const defaults = new Set<string>();
  for (const m of mappings) {
    if (m.defaultWarehouseId === warehouse.id) defaults.add(str(m.skuId));
    const type =
      m.outputType === 'metal' || m.outputType === 'sand'
        ? m.outputType
        : m.role === 'product'
          ? 'metal'
          : m.role === 'byproduct'
            ? 'sand'
            : null;
    if (!type) continue;
    const key = str(m.skuId);
    types.set(
      key,
      types.has(key) && types.get(key) !== type ? 'unknown' : type,
    );
  }
  const products = items.flatMap((item) => {
    const kind = types.get(item.id);
    if (!kind) return [];
    const rows = byProduct.get(item.id) ?? [];
    if (!rows.length && !defaults.has(item.id)) return [];
    let total = 0n,
      reserved = 0n,
      available = 0n;
    for (const b of rows) {
      const amount = stockMicros(str(b.quantity)),
        held = stockMicros(str(b.reservedQuantity));
      total += amount;
      reserved += held;
      if (b.quality === 'qualified') available += amount - held;
    }
    return [
      {
        ...item,
        baseUnitId: str(rows[0]?.baseUnitId),
        kind,
        quantity: stockQuantity(total),
        reserved: stockQuantity(reserved),
        available: stockQuantity(available),
      },
    ];
  });
  return {
    id: str(warehouse.id),
    name: str(warehouse.name),
    unitId,
    physicalUnitId,
    unit: str(units.find((u) => u.id === unitId)?.name),
    mixed: dimensions.size > 1,
    used: unitId ? stockQuantity(used) : null,
    capacity: compatible ? str(limit?.capacity) : '',
    warnPercent: Number(limit?.warnPercent ?? 90),
    version: Number(limit?.version ?? 0),
    ...capacityView(used, compatible ? limit : undefined),
    products,
  };
}
// The table and single-company market must use identical physical-stock and
// capacity rules. Restrict each batch to authorized companies and warehouses.
async function stockBatch(
  c: DatabaseConnection,
  ids: string[],
  p: MaterialPolicies,
) {
  const rows = async (table: string, active = false) => {
    const repo =
      table === 'warehouses' ? executionRepo(c, table, p) : c.repository(table);
    const values = await repo.findMany({
      filter:
        table === 'measureUnits'
          ? undefined
          : (f) =>
              f.and([
                f.or(ids.map((id) => f.string('subjectId').eq(id))),
                ...(active ? [f.string('status').eq('active')] : []),
              ]),
      limit: 20001,
    });
    if (values.length > 20000) return fail('STOCK_QUERY_TOO_BROAD');
    return values;
  };
  const [warehouses, balances, mappings, limits, units] = await Promise.all([
    rows('warehouses', true),
    rows('stockBalances'),
    rows('prdUnitMaterials', true),
    rows('salesWarehouseLimits'),
    rows('measureUnits'),
  ]);
  if (warehouses.length > 10000) return fail('STOCK_QUERY_TOO_BROAD');
  const items = await catalog(c, [
    ...new Set(mappings.map((m) => str(m.skuId))),
  ]);
  const group = (list: Row[], key: string) => {
    const index = new Map<string, Row[]>();
    for (const row of list) {
      const id = str(row[key]);
      if (!id) continue;
      if (!index.has(id)) index.set(id, []);
      index.get(id)!.push(row);
    }
    return index;
  };
  const byWarehouse = group(balances, 'warehouseId'),
    byCompany = group(mappings, 'subjectId');
  const capacityByWarehouse = new Map(limits.map((l) => [l.warehouseId, l]));
  return {
    authorizedWarehouses: new Set(warehouses.map((w) => str(w.id))),
    warehouses: warehouses
      .map((w) => ({
        subjectId: str(w.subjectId),
        ...warehouseView(
          w,
          byWarehouse.get(str(w.id)) ?? [],
          byCompany.get(str(w.subjectId)) ?? [],
          capacityByWarehouse.get(w.id),
          items,
          units,
        ),
      }))
      .filter((w) => w.products.length || w.version > 0)
      .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1)),
    units: units.map((u) => ({ id: str(u.id), name: str(u.name) })),
  };
}
export function readStock(
  c: DatabaseConnection,
  subjectId: string,
  p: MaterialPolicies,
) {
  return stockBatch(c, [subjectId], p);
}
export async function projectInventory(
  c: DatabaseConnection,
  p: MaterialPolicies,
  showShortName = true,
) {
  const companies = executionRepo(c, 'orgSubjects', p);
  const inventory = [];
  let limit = 60;
  for (let offset = 0; ; ) {
    const batch = await companies.findMany({
      filter: { type: 'company', status: 'active' },
      sort: (s) => s.field('id').asc(),
      limit,
      offset,
    });
    if (!batch.length) break;
    let stock;
    try {
      stock = await stockBatch(
        c,
        batch.map((co) => str(co.id)),
        p,
      );
    } catch (error) {
      // Narrow a large group without skipping projects or returning partial warehouse totals.
      if (
        batch.length < 2 ||
        !(error instanceof ApiError) ||
        error.reason !== 'STOCK_QUERY_TOO_BROAD'
      )
        throw error;
      limit = Math.ceil(batch.length / 2);
      continue;
    }
    const names = new Map(
      batch.map((co) => [
        str(co.id),
        {
          company: str(co.name) || str(co.code),
          shortName: showShortName ? str(co.shortName).trim() : '',
        },
      ]),
    );
    for (const w of stock.warehouses) {
      const info = names.get(w.subjectId);
      if (!w.products.length || !info) continue;
      inventory.push({
        company: info.company,
        ...(info.shortName ? { shortName: info.shortName } : {}),
        subjectId: w.subjectId,
        id: w.id,
        name: w.name,
        unit: w.unit,
        used: w.used,
        capacity: w.capacity,
        remaining: w.remaining,
        percent: w.percent,
        warning: w.warning,
        mixed: w.mixed,
        products: w.products.map(({ id, name, code, unit, quantity }) => ({
          id,
          name,
          code,
          unit,
          quantity,
        })),
      });
    }
    if (batch.length < limit) break;
    offset += batch.length;
  }
  return inventory.sort(
    (a, b) =>
      (b.percent ?? -1) - (a.percent ?? -1) ||
      (a.shortName || a.company).localeCompare(
        b.shortName || b.company,
        'zh-CN',
      ) ||
      a.name.localeCompare(b.name, 'zh-CN'),
  );
}

export async function saveLimit(
  c: DatabaseConnection,
  input: z.infer<typeof limitInput>,
  actor: string,
  p: MaterialPolicies,
) {
  const { warehouses, units } = await readStock(c, input.subjectId, p);
  const w = warehouses.find((v) => v.id === input.warehouseId);
  if (
    !w ||
    !units.some((u) => u.id === input.unitId) ||
    w.mixed ||
    (w.physicalUnitId && w.physicalUnitId !== input.unitId)
  )
    return fail('STOCK_WAREHOUSE_UNAVAILABLE');
  if (w.version !== input.version) return fail('STOCK_CONFLICT');
  const repo = c.repository('salesWarehouseLimits'),
    values = {
      ...input,
      version: input.version + 1,
      updatedBy: actor,
      updatedAt: new Date(),
    };
  if (w.version === 0) await repo.createOne({ values });
  else if (
    !(
      await repo.updateOne({
        filter: {
          warehouseId: w.id,
          subjectId: input.subjectId,
          version: w.version,
        },
        values,
      })
    ).record
  )
    return fail('STOCK_CONFLICT');
  return { version: values.version };
}

const wire = z.object({
  code: z.number(),
  msg: z.string().optional(),
  data: z.unknown().optional(),
  fileName: z.string().optional(),
  publishState: z.string().optional(),
  salesContract: z.string().optional(),
  formContract: z.string().optional(),
  outputFileName: z.string().nullish(),
});
async function remote(
  path:
    | 'result'
    | 'invitation'
    | 'decision'
    | 'publish'
    | 'upload'
    | 'options'
    | 'address'
    | 'removeAddress'
    | 'excludeLabel'
    | 'capabilities',
  input: object,
) {
  if (!bridgeEnabled()) return fail('MARKET_UNBOUND');
  const form = input instanceof FormData;
  const response = await fetch(
    process.env.SALES_QUOTE_URL!.replace(/\/+$/, '') +
      '/openapi/v1/quote/' +
      path,
    {
      method: path === 'capabilities' ? 'GET' : 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(form ? 110000 : 12000),
      headers: {
        Authorization: 'Bearer ' + process.env.SALES_QUOTE_TOKEN,
        ...(!form ? { 'Content-Type': 'application/json' } : {}),
      },
      body:
        path === 'capabilities'
          ? undefined
          : form
            ? input
            : JSON.stringify(input),
    },
  );
  if (!response.ok) throw new Error('Quote transport error');
  return wire.parse(await response.json());
}
const choice = z.object({
  id: remoteId,
  name: z
    .string()
    .nullish()
    .transform((v) => v || ''),
});
const historyRow = z.object({
  id: z.string(),
  info: z.string().nullish(),
  label: z.string().nullish(),
  img: z.string().nullish(),
  fileUrl: z.string().nullish(),
  method: z.string(),
  invoice: z.string(),
  tax: z.number().nullish(),
  deposit: z.coerce.string().nullish(),
  quoteScope: z.string().nullish(),
  companyAddrId: remoteId.nullish(),
  addressMasked: z.boolean(),
  companyMasked: z.boolean(),
  minNumber: z.number().nullish(),
  openBidTime: z.string().nullish(),
  diPrice: z.coerce.string().nullish(),
  addPrice: z.coerce.string().nullish(),
  quoteNumber: z.number().nullish(),
});
const optionData = z.object({
  roles: z.array(choice).min(1),
  roleId: remoteId,
  addresses: z.array(choice.extend({ region: z.string().optional() })),
  forceAddressMasked: z.boolean(),
  forceCompanyMasked: z.boolean(),
  forceEnterpriseQuoteOnly: z.boolean(),
  labels: z.array(z.string()),
  history: z.array(z.unknown()).max(10),
});
function saleContext(subjectId: string, actor: string, roleId?: number) {
  const { companyCode, operatorId } = operator(subjectId, actor);
  return { companyCode, operatorId, roleId };
}
type Scope = { subjectId: string; roleId: number };
function signPath(scope: Scope, actor: string, kind: FileKind, path: string) {
  const binding = saleContext(scope.subjectId, actor, scope.roleId);
  return createHmac('sha256', process.env.SALES_QUOTE_TOKEN!)
    .update(
      JSON.stringify([
        'market-file',
        scope.subjectId,
        actor,
        binding,
        kind,
        path,
      ]),
    )
    .digest('hex');
}
function validPath(path: string, kind: FileKind) {
  return (
    /^\/profile\/upload\/[\w/-]+\/(?:[\p{L}\p{N}_ .()-]+)$/u.test(path) &&
    !path.includes('..') &&
    (kind === 'media' ? mediaTypes : attachmentTypes).includes(extension(path))
  );
}
function asset(
  scope: Scope,
  actor: string,
  kind: FileKind,
  path: string,
  name?: string,
): Asset {
  if (!validPath(path, kind)) return fail('MARKET_UPLOAD_FAILED');
  return {
    path,
    signature: signPath(scope, actor, kind, path),
    name: name || path.split('/').pop()!,
    url:
      process.env.SALES_QUOTE_URL!.replace(/\/+$/, '') +
      path.split('/').map(encodeURIComponent).join('/'),
  };
}
function verifiedPaths(
  input: z.infer<typeof marketPublish>,
  actor: string,
  kind: FileKind,
) {
  const files = kind === 'media' ? input.media : input.attachments;
  const paths = files.map((f) => {
    if (
      !validPath(f.path, kind) ||
      signPath(input, actor, kind, f.path) !== f.signature
    )
      return fail('STOCK_FORBIDDEN');
    return f.path;
  });
  if (new Set(paths).size !== paths.length)
    return fail('MARKET_DUPLICATE_FILE');
  if (kind === 'media')
    paths.sort((a, b) => Number(isVideo(b)) - Number(isVideo(a)));
  return paths.join(',');
}
async function publicationWarehouse(
  c: DatabaseConnection,
  p: MaterialPolicies,
  subjectId: string,
  warehouseId: string,
) {
  const row = await executionRepo(c, 'warehouses', p).findOne({
    filter: { subjectId, id: warehouseId, status: 'active' },
  });
  if (!row) return fail('STOCK_FORBIDDEN');
  return {
    warehouseAddress: readWarehouseAddress(row),
    warehouseRevision: Number(row.revision),
  };
}
export async function publicationOptions(
  c: DatabaseConnection,
  input: z.infer<typeof optionsInput>,
  actor: string,
  p: MaterialPolicies,
): Promise<PublicationOptions> {
  const ctx = saleContext(input.subjectId, actor, input.roleId);
  const warehouse = input.warehouseId
    ? await publicationWarehouse(c, p, input.subjectId, input.warehouseId)
    : {};
  try {
    const response = await remote('options', ctx);
    if (response.code !== 200) throw new Error();
    const data = optionData.parse(response.data);
    if (
      (input.roleId && input.roleId !== data.roleId) ||
      !data.roles.some((r) => r.id === data.roleId)
    )
      throw new Error();
    const scope = { subjectId: input.subjectId, roleId: data.roleId };
    const from = (raw: string | null | undefined, kind: FileKind) =>
      (raw || '')
        .split(',')
        .filter((p) => validPath(p, kind))
        .slice(0, 9)
        .map((p) => asset(scope, actor, kind, p));
    // Platform history includes other products. Only reuse ERP-linked goods from this bin and SKU.
    const history = data.history.flatMap((raw) => {
      const parsed = historyRow.safeParse(raw);
      return parsed.success ? [parsed.data] : [];
    });
    const matchedGoods =
      input.skuId && history.length
        ? new Set(
            (
              await c.repository('salesMarketLots').findMany({
                filter: (f) =>
                  f.and([
                    f.string('subjectId').eq(input.subjectId),
                    f.string('skuId').eq(input.skuId!),
                    ...(input.warehouseId
                      ? [f.string('warehouseId').eq(input.warehouseId)]
                      : []),
                    f.or(history.map((h) => f.string('goodsId').eq(h.id))),
                  ]),
                select: (s) => s.fields('goodsId'),
                limit: history.length,
              })
            ).map((l) => str(l.goodsId)),
          )
        : null;
    const suggested = binding(input.subjectId)?.addressId;
    return {
      ...data,
      ...warehouse,
      defaultAddressId:
        data.addresses.find((a) => a.id === suggested)?.id ?? null,
      history: history.flatMap((h) => {
        if (matchedGoods && !matchedGoods.has(h.id)) return [];
        return [
          {
            id: h.id,
            info: h.info ?? '',
            label: h.label ?? '',
            method: h.method,
            invoice: h.invoice,
            companyAddrId: h.companyAddrId ?? null,
            addressMasked: h.addressMasked || data.forceAddressMasked,
            companyMasked: h.companyMasked || data.forceCompanyMasked,
            quoteScope: data.forceEnterpriseQuoteOnly
              ? '1'
              : (h.quoteScope ?? '0'),
            deposit: h.deposit ?? '0',
            tax: h.tax ?? 0,
            minNumber: h.minNumber ?? 1,
            openBidTime: (h.openBidTime ?? '').replace(' ', 'T').slice(0, 16),
            diPrice: h.diPrice ?? '',
            addPrice: h.addPrice ?? '',
            quoteNumber: h.quoteNumber ?? 1,
            media: from(h.img, 'media'),
            attachments: from(h.fileUrl, 'attachment'),
          },
        ];
      }),
    };
  } catch {
    return fail('MARKET_OPTIONS_FAILED');
  }
}
export async function changePublicationOptions(
  input: z.infer<typeof optionChange>,
  actor: string,
) {
  const { subjectId, roleId, action, ...fields } = input;
  const ctx = saleContext(subjectId, actor, roleId);
  try {
    const response = await remote(action, { ...ctx, ...fields });
    if (response.code !== 200) throw new Error();
    return action === 'address'
      ? z.object({ id: remoteId }).parse(response.data)
      : { ok: true };
  } catch {
    return fail('MARKET_OPTIONS_FAILED');
  }
}
export async function uploadMarketFile(
  input: z.infer<typeof uploadQuery>,
  actor: string,
  file: File,
) {
  const ctx = saleContext(input.subjectId, actor, input.roleId);
  const kind = input.kind;
  if (
    !file.size ||
    file.size > fileLimit ||
    !(kind === 'media' ? mediaTypes : attachmentTypes).includes(
      extension(file.name),
    )
  )
    return fail('MARKET_UPLOAD_FAILED');
  const form = new FormData();
  for (const [key, value] of Object.entries({ ...ctx, kind }))
    form.set(key, String(value));
  const ext = extension(file.name);
  const safe =
    file.name
      .slice(0, -ext.length - 1)
      .replace(/[^\p{L}\p{N}_-]/gu, '_')
      .slice(0, 60) || 'product';
  form.set('file', file, safe + '.' + ext);
  try {
    const result = await remote('upload', form);
    const path =
      kind === 'media' && isVideo(file.name)
        ? result.outputFileName || result.fileName
        : result.fileName;
    if (result.code === 200 && path)
      return asset(input, actor, kind, path, file.name);
  } catch {
    /* do not pass through upstream secrets */
  }
  return fail('MARKET_UPLOAD_FAILED');
}

export async function preparePublish(
  c: DatabaseConnection,
  input: z.infer<typeof marketPublish>,
  actor: string,
  p: MaterialPolicies,
) {
  const location = {
    subjectId: input.subjectId,
    warehouseId: input.warehouseId,
    skuId: input.skuId,
  };
  const physical = await c
    .repository('stockBalances')
    .findOne({ filter: { ...location, quality: 'qualified' } });
  if (!physical) return fail('STOCK_INSUFFICIENT');
  await lockStockRow(c, 'stockBalances', str(physical.id));
  const warehouse = (await readStock(c, input.subjectId, p)).warehouses.find(
    (w) => w.id === input.warehouseId,
  );
  const item = warehouse?.products.find((v) => v.id === input.skuId);
  if (!item?.active || item.kind !== 'metal' || !item.unit)
    return fail('STOCK_MATERIAL_UNAVAILABLE');
  const lots = c.repository('salesMarketLots');
  const active = await lots.findMany({
    filter: (f) =>
      f.and([
        f.string('subjectId').eq(input.subjectId),
        f.string('warehouseId').eq(input.warehouseId),
        f.string('skuId').eq(input.skuId),
        f.or(['sending', 'active'].map((v) => f.string('state').eq(v))),
      ]),
    limit: 10001,
  });
  const held = active.reduce(
    (total, row) => total + stockMicros(str(row.quantity)),
    0n,
  );
  if (
    active.length > 10000 ||
    stockMicros(input.quantity) + held > stockMicros(item.available)
  )
    return fail('STOCK_INSUFFICIENT');
  if (input.warehouseRevision !== undefined) {
    const current = await publicationWarehouse(
      c,
      p,
      input.subjectId,
      input.warehouseId,
    );
    if (input.warehouseRevision !== current.warehouseRevision)
      return fail('MARKET_WAREHOUSE_CHANGED');
  }
  const tags = publicationTags(item.name, [input.label]);
  const label = tags.join(',');
  if (!tags[0] || label.length > 100) return fail('MARKET_TAG_LIMIT');
  const payload = makePayload({ ...input, label }, actor);
  await lots.createOne({
    values: {
      ...location,
      id: input.requestKey,
      actorId: actor,
      product: item.name,
      unit: item.unit,
      quantity: input.quantity,
      payload,
      state: 'sending',
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  return { id: input.requestKey };
}
function identity(row: Row) {
  const input = row.payload as Payload;
  if (binding(str(row.subjectId))?.companyCode !== input.onBehalfOfCompanyId)
    return fail('MARKET_UNBOUND');
  return {
    companyCode: input.onBehalfOfCompanyId,
    reference: input.clientRequestId,
    goodsId: str(row.goodsId),
  };
}
export function checkedSnapshot(row: Row, data: unknown) {
  const snap = snapshotSchema.parse(data);
  if (
    snap.reference !== 'erp-sale-' + str(row.id) ||
    snap.goodsId !== row.goodsId ||
    snap.method !== (row.payload as Payload).pricingMethod
  )
    throw new Error('Quote reference mismatch');
  return snap;
}
const terminal = new Set(['2', '3', '4', '7', '8', '9', '10', '11']);
async function writeSnapshot(db: DatabaseManager, row: Row, values: Row) {
  return db.repository('salesMarketLots').updateOne({
    filter: {
      id: str(row.id),
      version: Number(row.version),
      subjectId: str(row.subjectId),
    },
    values: {
      ...values,
      version: Number(row.version) + 1,
      updatedAt: new Date(),
    },
  });
}
async function storeSnapshot(db: DatabaseManager, row: Row, raw: unknown) {
  const snap = checkedSnapshot(row, raw);
  return writeSnapshot(db, row, {
    state: terminal.has(snap.status) ? 'closed' : 'active',
    snapshot: snap,
    issue: null,
  });
}
// A network timeout may happen after the remote commit. Replay the exact same
// request, including its absolute close time, never mint a second reference.
export async function syncLot(db: DatabaseManager, row: Row) {
  if (!['sending', 'active'].includes(str(row.state))) return;
  try {
    const key = identity(row);
    if (row.state === 'sending') {
      const check = await remote('capabilities', {});
      if (
        check.code !== 200 ||
        check.salesContract !== 'erp-sale-v1' ||
        check.formContract !== 'erp-publish-v2'
      ) {
        await writeSnapshot(db, row, { issue: 'CHECK_VERSION' });
        return;
      }
      const response = await remote('publish', row.payload as Payload);
      if (response.code !== 200) {
        const message = response.msg ?? '';
        const rejected = response.publishState === 'REJECTED';
        await writeSnapshot(db, row, {
          state: rejected ? 'failed' : 'sending',
          issue: rejected ? message.slice(0, 110) : 'PUBLISH_UNCERTAIN',
        });
        return;
      }
      const goodsId = z
        .union([z.number().int().safe().positive(), z.string().regex(/^\d+$/)])
        .parse(response.data);
      const saved = await writeSnapshot(db, row, {
        goodsId: String(goodsId),
        state: 'active',
        issue: null,
      });
      if (saved.record) await syncLot(db, saved.record);
      return;
    }
    const response = await remote('result', key);
    if (response.code !== 200) throw new Error('Quote unavailable');
    await storeSnapshot(db, row, response.data);
  } catch {
    await writeSnapshot(db, row, {
      issue: row.state === 'sending' ? 'PUBLISH_UNCERTAIN' : 'SYNC_FAILED',
    });
  }
}
export async function syncMarket(db: DatabaseManager, subjectId?: string) {
  const rows = await db.repository('salesMarketLots').findMany({
    filter: (f) =>
      f.and([
        ...(subjectId ? [f.string('subjectId').eq(subjectId)] : []),
        f.or([f.string('state').eq('sending'), f.string('state').eq('active')]),
      ]),
    sort: (s) => [s.field('updatedAt').asc()],
    limit: 60,
  });
  for (let i = 0; i < rows.length; i += 5)
    await Promise.all(rows.slice(i, i + 5).map((r) => syncLot(db, r)));
}
// Poster photos come only from this lot's signed publication media, never from a URL supplied by the browser.
async function invitationPhoto(img: string) {
  const path = img
    .split(',')
    .find((v) => validPath(v, 'media') && /\.(png|jpe?g|webp)$/i.test(v));
  if (!path) return null;
  const max = 6 * 1024 * 1024;
  try {
    const response = await fetch(
      process.env.SALES_QUOTE_URL!.replace(/\/+$/, '') +
        path.split('/').map(encodeURIComponent).join('/'),
      { redirect: 'error', signal: AbortSignal.timeout(4500) },
    );
    const mime = response.headers.get('content-type')?.split(';')[0];
    if (
      !response.ok ||
      !response.body ||
      !mime ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(mime) ||
      Number(response.headers.get('content-length')) > max
    ) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (!(part.value instanceof Uint8Array)) {
        await reader.cancel();
        return null;
      }
      size += part.value.byteLength;
      if (size > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(part.value);
    }
    return size
      ? 'data:' + mime + ';base64,' + Buffer.concat(chunks).toString('base64')
      : null;
  } catch {
    return null;
  }
}

const invitationResult = z.object({
  reference: z.string(),
  goodsId: z.string().regex(/^\d+$/),
  method: z.enum(['0', '1', '2']),
  scope: z.enum(['0', '1', '2']),
  close: z.string(),
  region: z.string().max(240).optional(),
  code: z
    .string()
    .max(710000)
    .regex(/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/)
    .nullish(),
});

export async function salesInvitation(
  c: DatabaseConnection,
  input: z.infer<typeof invitationInput>,
  actor: string,
  p: MaterialPolicies,
): Promise<SalesInvitation> {
  const row = await c.repository('salesMarketLots').findOne({
    filter: { id: input.id, subjectId: input.subjectId, actorId: actor },
  });
  if (!row) return fail('STOCK_FORBIDDEN');
  const payload = row.payload as Payload;
  const link = operator(input.subjectId, actor);
  if (
    link.operatorId !== payload.onBehalfOfUserId ||
    !(await executionRepo(c, 'warehouses', p).exists({
      filter: {
        id: str(row.warehouseId),
        subjectId: input.subjectId,
        status: 'active',
      },
    }))
  )
    return fail('STOCK_FORBIDDEN');
  const snap = row.snapshot as Snapshot | null;
  if (
    row.state !== 'active' ||
    row.issue ||
    !row.goodsId ||
    !snap?.inviteOpen ||
    snap.decision ||
    snap.status !== '0'
  )
    return fail('MARKET_INVITATION_CLOSED');
  const key = identity(row);
  const response = await remote('invitation', {
    ...key,
    operatorId: link.operatorId,
    roleId: payload.inquiryBusinessRoleId,
  }).catch(() => fail('MARKET_INVITATION_FAILED'));
  if (response.code !== 200) return fail('MARKET_INVITATION_CLOSED');
  const result = invitationResult.safeParse(response.data);
  if (!result.success) return fail('MARKET_INVITATION_FAILED');
  const live = result.data;
  if (
    live.goodsId !== key.goodsId ||
    live.reference !== key.reference ||
    live.method !== payload.pricingMethod ||
    live.close !== payload.openBidTime ||
    !(Date.parse(live.close.replace(' ', 'T') + '+08:00') > Date.now())
  )
    return fail('MARKET_INVITATION_CLOSED');
  return {
    goodsId: live.goodsId,
    product: str(row.product),
    quantity: str(row.quantity),
    unit: str(row.unit),
    scope: live.scope,
    region: live.region ?? '',
    method: live.method,
    close: live.close,
    code: live.code ?? null,
    photo: live.code ? await invitationPhoto(payload.img) : null,
  };
}

export async function decideSale(
  db: DatabaseManager,
  input: z.infer<typeof marketDecision>,
  actor: string,
  p: MaterialPolicies,
) {
  const row = await db.repository('salesMarketLots').findOne({
    filter: {
      id: input.id,
      subjectId: input.subjectId,
      actorId: actor,
      state: 'active',
    },
  });
  if (!row) return fail('STOCK_FORBIDDEN');
  const link = operator(input.subjectId, actor);
  if (link.operatorId !== (row.payload as Payload).onBehalfOfUserId)
    return fail('STOCK_FORBIDDEN');
  const current = row.snapshot as Snapshot | null;
  if (
    row.issue ||
    !current ||
    current.decision !== 'OPEN' ||
    current.method !== '0' ||
    current.commentId !== input.commentId ||
    current.price !== input.price ||
    current.deadline !== input.deadline ||
    input.deadline <= Date.now()
  )
    return fail('MARKET_CONFLICT');
  if (input.accept) {
    const stock = await readStock(db.connection(), input.subjectId, p);
    const item = stock.warehouses
      .find((w) => w.id === row.warehouseId)
      ?.products.find((v) => v.id === row.skuId);
    if (
      !item?.active ||
      item.kind !== 'metal' ||
      stockMicros(item.available) < stockMicros(str(row.quantity))
    )
      return fail('STOCK_INSUFFICIENT');
  }
  const key = identity(row);
  try {
    const response = await remote('decision', {
      ...key,
      operatorId: link.operatorId,
      accept: input.accept,
      price: input.price,
      commentId: input.commentId,
      deadline: input.deadline,
    });
    if (response.code !== 200) throw new Error('Decision refused');
    const snapshot = checkedSnapshot(row, response.data);
    if (snapshot.decision === 'OPEN') throw new Error('Decision not applied');
    const result = await storeSnapshot(db, row, snapshot);
    if (!result.record) await refreshOne(db, input.id, input.subjectId);
    return { id: input.id, decision: snapshot.decision ?? null };
  } catch {
    await refreshOne(db, input.id, input.subjectId);
    return fail('MARKET_CONFLICT');
  }
}
export async function refreshOne(
  db: DatabaseManager,
  id: string,
  subjectId: string,
) {
  const row = await db
    .repository('salesMarketLots')
    .findOne({ filter: { id, subjectId } });
  if (row) await syncLot(db, row);
}
export async function marketBoard(
  c: DatabaseConnection,
  subjectId: string,
  actor: string,
  p: MaterialPolicies,
  showPrice: boolean,
) {
  const { authorizedWarehouses, ...stock } = await readStock(c, subjectId, p);
  const config = binding(subjectId),
    operatorId = config?.operators[actor];
  const connected = !!operatorId && bridgeEnabled();
  const repo = c.repository('salesMarketLots');
  const [live, closed] = showPrice
    ? await Promise.all(
        [true, false].map((active) =>
          repo.findMany({
            filter: (f) =>
              f.and([
                f.string('subjectId').eq(subjectId),
                f.or(
                  (active ? ['sending', 'active'] : ['closed', 'failed']).map(
                    (s) => f.string('state').eq(s),
                  ),
                ),
              ]),
            sort: (s) => [s.field('createdAt').desc()],
            limit: active ? 10000 : 50,
          }),
        ),
      )
    : [[], []];
  const held = new Map<string, bigint>();
  for (const lot of live) {
    const key = str(lot.warehouseId) + '/' + str(lot.skuId);
    held.set(key, (held.get(key) ?? 0n) + stockMicros(str(lot.quantity)));
  }
  const warehouses = stock.warehouses.map((w) => ({
    ...w,
    products: w.products.map((item) => {
      if (!showPrice || item.kind !== 'metal') return item;
      const offered = held.get(w.id + '/' + item.id) ?? 0n;
      const available = stockMicros(item.available);
      return {
        ...item,
        offered: stockQuantity(offered),
        publishable: stockQuantity(
          available > offered ? available - offered : 0n,
        ),
      };
    }),
  }));
  const refs = closed
    .filter(
      (v) =>
        v.state === 'closed' && authorizedWarehouses.has(str(v.warehouseId)),
    )
    .map((v) => 'erp-sale-' + str(v.id));
  const linked =
    refs.length && p.salesOrders && p.salesOrders.read !== false
      ? await executionRepo(c, 'salesOrders', p).findMany({
          filter: (f) =>
            f.and([
              f.string('subjectId').eq(subjectId),
              f.string('status').ne('cancelled'),
              f.or(refs.map((ref) => f.string('sourceRef').eq(ref))),
            ]),
          limit: refs.length,
        })
      : [];
  const ordersByRef = new Map(
    linked
      .filter((row) => row.id && row.code)
      .map((row) => [
        str(row.sourceRef),
        { id: str(row.id), code: str(row.code) },
      ]),
  );
  const lots = [...live, ...closed]
    .filter((row) => authorizedWarehouses.has(str(row.warehouseId)))
    .map((row) => {
      const payload = row.payload as Payload;
      return {
        id: str(row.id),
        goodsId: str(row.goodsId),
        order: ordersByRef.get('erp-sale-' + str(row.id)),
        warehouseId: str(row.warehouseId),
        skuId: str(row.skuId),
        product: str(row.product),
        quantity: str(row.quantity),
        unit: str(row.unit),
        state: str(row.state),
        issue: str(row.issue),
        method: payload.pricingMethod,
        close: payload.openBidTime,
        snapshot: row.snapshot as Snapshot | null,
        owner:
          connected &&
          row.actorId === actor &&
          operatorId === payload.onBehalfOfUserId &&
          config?.companyCode === payload.onBehalfOfCompanyId,
      };
    });
  return { ...stock, warehouses, lots, connected };
}
