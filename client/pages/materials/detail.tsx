import { useCan } from '@nocobase/app-plugin-authorization/client';
import { FuturesLabel } from './futures.js';
import { useMobileWorkspace } from '../../hooks/use-mobile-workspace.js';
import { useSourceReason } from '#hooks/use-source-reason';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { useTranslation } from '@nocobase/i18n/client';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { GovernanceTaskSource } from '#components/demand-governance/task-source';
import { Link, Outlet, useLocation, useParams } from 'react-router';
import { RouteDrawer } from '#components/route-drawer';
import { RouteChildPage } from '#components/route-child-page';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { BackButton } from '#components/back-button';
import { LongText } from '#components/long-text';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '#components/ui/card';
import {
  statusKey,
  pathFor,
  kindFromPath,
  fields,
  pageId,
  resourceFor,
  large,
  referenceIds,
  canEdit,
  text,
  actionPermission,
  type Row,
  type Kind,
  type Attribute,
} from './model.js';
import {
  useMaterialCan,
  useMaterialOptions,
  useMaterialRecord,
} from './hooks.js';
import { ErrorNotice, Loading, Refresh } from './controls.js';
import { MaterialRecordHistory } from './record-history.js';
const openSuggestion = (row: Row) =>
  Array.isArray(row.linkedSkus) &&
  (row.linkedSkus as Row[]).find(
    (v) => v.relation === 'proposed' && v.status !== 'inactive',
  );
function RelatedLink({
  kind,
  row,
}: {
  kind: 'unitRules' | 'references' | 'tagLinks';
  row: Row;
}) {
  const { t } = useTranslation(),
    location = useLocation(),
    write = useMaterialCan(kind);
  const page = useCan({
    resource: { type: 'page', id: pageId(kind) },
    action: 'access',
  });
  return write.can && page.can ? (
    <Button
      variant='outline'
      size='sm'
      nativeButton={false}
      render={
        <Link
          state={{ fromMaterial: row.id, returnSearch: location.search }}
          to={pathFor(kind) + '/new?fromSku=' + row.id}
        />
      }
    >
      {t('materials.flow.' + kind)}
    </Button>
  ) : null;
}
export function WorkflowActions({
  kind,
  row,
}: {
  kind: ReturnType<typeof kindFromPath>;
  row: Row;
}) {
  const { t } = useTranslation(),
    location = useLocation(),
    maintain = useMaterialCan('skus'),
    update = useMaterialCan(kind),
    review = useMaterialCan(kind, 'review'),
    sourceReview = useCan({
      resource: { type: 'composite', id: 'materials.sources' },
      action: 'resolve',
    });
  const needsSource = kind === 'requests' && Boolean(row.sourceLinked);
  const actions = (row.workflow?.available ?? []).filter(
    (a) =>
      a.allowed &&
      (!needsSource ||
        !['resolve', 'return'].includes(a.name) ||
        sourceReview.can) &&
      (a.name !== 'propose' || (maintain.can && !openSuggestion(row))) &&
      (actionPermission(kind, a.name) === 'review' ? review.can : update.can) &&
      !a.name.startsWith('edit'),
  );
  const primary = actions.find((a) =>
    ['propose', 'resolve', 'submit', 'approve'].includes(a.name),
  );
  if (
    !actions.length &&
    needsSource &&
    review.can &&
    !sourceReview.can &&
    !sourceReview.isPending &&
    row.workflow?.available.some(
      (a) => a.allowed && ['resolve', 'return'].includes(a.name),
    )
  )
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {t('materials.sourceReviewAccess')}
      </p>
    );
  return actions.length ? (
    <Card>
      <CardHeader>
        <CardTitle>{t('materials.availableActions')}</CardTitle>
      </CardHeader>
      <CardContent className='flex flex-wrap gap-2'>
        {actions.map((a) => (
          <Button
            key={a.name}
            variant={a === primary ? 'default' : 'outline'}
            nativeButton={false}
            render={
              <Link
                to={{ pathname: `actions/${a.name}`, search: location.search }}
              />
            }
          >
            {t(
              kind === 'requests' && a.name === 'submit'
                ? 'materials.flow.submitRequest'
                : `materials.transitions.${a.name}`,
            )}
          </Button>
        ))}
      </CardContent>
    </Card>
  ) : null;
}
export default function MaterialDetail({
  kind: fixedKind,
  idParam,
}: { kind?: Kind; idParam?: 'linkedSkuId' } = {}) {
  const mobile = useMobileWorkspace();
  const { t, i18n } = useTranslation(),
    sourceReason = useSourceReason(),
    cache = useQueryClient(),
    location = useLocation(),
    params = useParams(),
    kind = fixedKind ?? kindFromPath(location.pathname),
    id = idParam
      ? params[idParam]
      : (params.sourceRequestId ?? params.recordId);
  const read = useMaterialCan(kind, 'read'),
    write = useMaterialCan(kind),
    newSku = useMaterialCan('skus'),
    skuRead = useMaterialCan('skus', 'read'),
    historyRead = useMaterialCan('history', 'read'),
    catalog = kind === 'skus' && !read.can;
  const governanceBusy = useIsFetching({
    predicate: (query) =>
      (query.queryKey[0] === 'material-source' && query.queryKey[1] === id) ||
      (query.queryKey[1] === 'attachment-metadata' && query.queryKey[3] === id),
  });
  const pageFields = usePageFieldVisibility(`${pageId(kind)}-detail`);
  const fieldResource = `materials.${resourceFor(kind)}`;
  const linkedUnavailable = idParam === 'linkedSkuId' && !read.can;
  const record = useMaterialRecord(
      kind,
      read.isPending || linkedUnavailable ? undefined : id,
      catalog,
    ),
    row = record.data?.data,
    options = useMaterialOptions(kind, '', referenceIds(row ?? {}), read.can);
  const publicDetail = useMaterialRecord(
    'skus',
    kind === 'skus' && row?.status === 'active' && !catalog ? id : undefined,
    true,
  );
  const full = large.includes(kind),
    link = (pathname: string) => ({ pathname, search: location.search });
  const display = (key: string, value: unknown) => {
    const spec = fields[kind].find((v) => v.key === key);
    if (value === null || value === undefined || value === '') return '—';
    if (spec?.type === 'ref')
      return (
        options.data?.data[spec.source ?? text(row?.targetKind)]?.rows.find(
          (v) => v.id === value,
        )?.name ?? t('materials.unavailable')
      );
    if (spec?.choices) return t(`materials.enums.${text(value)}`);
    if (typeof value === 'boolean')
      return t(value ? 'materials.yes' : 'materials.no');
    if (key === 'warnPercent' && text(value)) return `${text(value)}%`;
    return text(value) || '—';
  };
  const edit =
    row && write.can && canEdit(kind, row) && !row.sourceLinked ? (
      <Button
        variant='outline'
        nativeButton={false}
        render={<Link to={link('edit')} />}
      >
        {t('materials.edit')}
      </Button>
    ) : null;
  const fromSku = new URLSearchParams(location.search).get('fromSku');
  const extra = catalog ? row : publicDetail.data?.data;
  const content =
    linkedUnavailable && !read.isPending ? (
      <p>{t('materials.http403')}</p>
    ) : record.isError ? (
      <ErrorNotice error={record.error} retry={() => void record.refetch()} />
    ) : !row ? (
      <Loading variant='detail' />
    ) : (
      <div className='flex flex-col gap-6'>
        {fromSku &&
          /^[a-f0-9-]{36}$/i.test(fromSku) &&
          (kind === 'references' || kind === 'unitRules') && (
            <Link
              className='text-sm text-primary underline'
              to={pathFor('skus') + '/' + fromSku}
            >
              {t('materials.flow.backToMaterial')}
            </Link>
          )}
        {!catalog ? <WorkflowActions kind={kind} row={row} /> : null}
        {kind === 'skus' && row.status === 'active' && !catalog && !mobile && (
          <div className='flex flex-wrap gap-2'>
            <RelatedLink kind='unitRules' row={row} />
            <RelatedLink kind='references' row={row} />
            <RelatedLink kind='tagLinks' row={row} />
          </div>
        )}
        <Card>
          <CardHeader>
            <CardTitle>{t('materials.basic')}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className='grid gap-x-8 gap-y-3 sm:grid-cols-2'>
              {['name', 'code', ...fields[kind].map((v) => v.key), 'notes']
                .filter(
                  (key) =>
                    (!catalog ||
                      ['name', 'code', 'managementMode'].includes(key)) &&
                    (['name', 'code'].includes(key) ||
                      pageFields.visible(fieldResource, key)),
                )
                .map((key) => (
                  <div
                    key={key}
                    className={`grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2 ${
                      key === 'notes' ? 'sm:col-span-2' : ''
                    }`}
                  >
                    <dt className='text-sm text-muted-foreground'>
                      {t(`materials.fields.${key}`)}
                    </dt>
                    <dd>
                      <LongText>{display(key, row[key])}</LongText>
                    </dd>
                  </div>
                ))}
              {!catalog &&
                row.futuresSymbol &&
                pageFields.visible(fieldResource, 'futuresSymbol') && (
                  <div className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2'>
                    <dt className='text-sm text-muted-foreground'>
                      {t('materials.fields.futuresSymbol')}
                    </dt>
                    <dd>
                      <FuturesLabel info={row.futuresSymbol} />
                    </dd>
                  </div>
                )}
              <div className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2'>
                <dt className='text-sm text-muted-foreground'>
                  {t('materials.fields.status')}
                </dt>
                <dd>
                  <StatusBadge
                    tone={
                      ['active', 'resolved'].includes(row.status)
                        ? 'success'
                        : row.status === 'pending'
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {t(statusKey(row))}
                  </StatusBadge>
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>
        {kind === 'skus' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('materials.attributes')}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className='grid gap-x-8 gap-y-3 sm:grid-cols-2'>
                {Object.entries(
                  (row.attributeValues ?? {}) as Record<string, string>,
                ).map(([key, value]) => {
                  const name = options.data?.data.names?.rows.find(
                    (v) => v.id === row.materialNameId,
                  );
                  const template = options.data?.data.templates?.rows.find(
                    (v) => v.id === name?.templateId,
                  );
                  const publicLabel = (
                    extra?.attributeLabels as
                      | Record<string, { title: string; unit: string }>
                      | undefined
                  )?.[key];
                  const attr = ((template?.fields ?? []) as Attribute[]).find(
                    (v) => v.key === key,
                  );
                  return (
                    <div
                      key={key}
                      className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2'
                    >
                      <dt className='text-sm text-muted-foreground'>
                        {attr?.title ??
                          publicLabel?.title ??
                          (key === 'specification'
                            ? t('materials.flow.specification')
                            : key)}
                        {attr?.unit || publicLabel?.unit
                          ? ` (${attr?.unit ?? publicLabel?.unit})`
                          : ''}
                      </dt>
                      <dd>{value || '—'}</dd>
                    </div>
                  );
                })}
              </dl>
              {Object.keys(row.attributeValues ?? {}).length === 0 ? (
                <p className='text-sm text-muted-foreground'>
                  {t('materials.noAttributes')}
                </p>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
        {kind === 'templates' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('materials.templateFields')}</CardTitle>
            </CardHeader>
            <CardContent className='flex flex-col gap-4'>
              {(row.fields as Attribute[]).map((attr) => (
                <div key={attr.key} className='rounded-lg border p-4'>
                  <p className='font-medium'>
                    {attr.title} · {attr.key}
                  </p>
                  <p className='text-sm text-muted-foreground'>
                    {t(`materials.enums.${attr.type}`)}
                    {attr.unit ? ` · ${attr.unit}` : ''} ·{' '}
                    {t(
                      attr.required
                        ? 'materials.attribute.required'
                        : 'materials.optional',
                    )}
                    {attr.identity
                      ? ` · ${t('materials.attribute.identity')}`
                      : ''}
                  </p>
                  {attr.options?.length ? (
                    <p>{attr.options.join(' / ')}</p>
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}
        {extra ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('materials.catalogRelations')}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className='grid gap-x-8 gap-y-3 sm:grid-cols-2'>
                <div className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2'>
                  <dt className='text-sm text-muted-foreground'>
                    {t('materials.baseUnitLabel')}
                  </dt>
                  <dd>{text(extra.baseUnitName) || '—'}</dd>
                </div>
                {((extra.packages ?? []) as Row[]).length ? (
                  <div className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2'>
                    <dt className='text-sm text-muted-foreground'>
                      {t('materials.packagesLabel')}
                    </dt>
                    <dd className='flex flex-col gap-1'>
                      {((extra.packages ?? []) as Row[]).map((v) => (
                        <span key={v.id}>
                          {v.name} · {text(v.denominator)} : {text(v.numerator)}
                          {v.conversionMode === 'reference'
                            ? ` · ${t('materials.referenceConversion')} ±${text(v.variancePercent)}%`
                            : ''}
                        </span>
                      ))}
                    </dd>
                  </div>
                ) : null}
                {((extra.aliases ?? []) as Row[]).length ? (
                  <div className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2'>
                    <dt className='text-sm text-muted-foreground'>
                      {t('materials.aliasesLabel')}
                    </dt>
                    <dd className='flex flex-wrap gap-1'>
                      {((extra.aliases ?? []) as Row[]).map((v) => (
                        <span
                          key={v.id}
                          className='rounded-md border border-border px-1.5 py-0.5 text-xs'
                        >
                          {v.name}
                        </span>
                      ))}
                    </dd>
                  </div>
                ) : null}
                {((extra.tags ?? []) as Row[]).length ? (
                  <div className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2'>
                    <dt className='text-sm text-muted-foreground'>
                      {t('materials.tagsLabel')}
                    </dt>
                    <dd className='flex flex-wrap gap-1'>
                      {((extra.tags ?? []) as Row[]).map((v) => (
                        <span
                          key={v.id}
                          className='rounded-md border border-border px-1.5 py-0.5 text-xs'
                        >
                          {v.name}
                          {v.inherited ? ` · ${t('materials.inherited')}` : ''}
                        </span>
                      ))}
                    </dd>
                  </div>
                ) : null}
              </dl>
              {extra.relationsTruncated ? (
                <p className='text-sm text-muted-foreground'>
                  {t('materials.relationCap')}
                </p>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
        {kind === 'requests' &&
        Array.isArray(row.linkedSkus) &&
        row.linkedSkus.length ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('materials.linkedSkus')}</CardTitle>
            </CardHeader>
            <CardContent className='flex flex-col gap-3'>
              {(row.linkedSkus as Row[]).map((sku) => (
                <div
                  key={`${sku.id}-${text(sku.relation)}`}
                  className='flex flex-wrap items-center justify-between gap-2'
                >
                  <span>
                    {sku.name} · {sku.code} ·{' '}
                    {t(`materials.states.${sku.status}`)} ·{' '}
                    {t(`materials.relations.${text(sku.relation)}`)}
                  </span>
                  {!mobile &&
                    newSku.can &&
                    skuRead.can &&
                    sku.status === 'draft' &&
                    row.status === 'pending' && (
                      <div className='flex flex-wrap gap-2'>
                        <Button
                          nativeButton={false}
                          variant='outline'
                          render={
                            <Link to={link('skus/' + sku.id + '/edit')} />
                          }
                        >
                          {t('materials.flow.resume')}
                        </Button>
                        <Button
                          nativeButton={false}
                          render={
                            <Link
                              to={link('skus/' + sku.id + '/actions/submit')}
                            />
                          }
                        >
                          {t('materials.transitions.submit')}
                        </Button>
                      </div>
                    )}
                  {!mobile && skuRead.can && sku.status === 'pending' && (
                    <span className='text-sm text-muted-foreground'>
                      {t('materials.flow.building')}
                    </span>
                  )}
                  {!mobile && skuRead.can ? (
                    <Button
                      variant='outline'
                      nativeButton={false}
                      render={<Link to={link(`skus/${sku.id}`)} />}
                    >
                      {t('materials.view')}
                    </Button>
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}
        {kind === 'requests' && Boolean(row.sourceLinked) && (
          <GovernanceTaskSource taskId={row.id} />
        )}
        {kind === 'requests' &&
        row.status === 'pending' &&
        newSku.can &&
        write.can &&
        !openSuggestion(row) &&
        !mobile ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('materials.requestHandling')}</CardTitle>
            </CardHeader>
            <CardContent className='flex flex-col gap-3'>
              <p className='text-sm text-muted-foreground'>
                {t('materials.requestHandlingHelp')}
              </p>
              <Button
                nativeButton={false}
                variant='outline'
                render={<Link to={link('newSku')} />}
              >
                {t('materials.newSkuFromRequest')}
              </Button>
            </CardContent>
          </Card>
        ) : null}
        {!catalog ? (
          historyRead.can ? (
            <MaterialRecordHistory
              kind={kind}
              recordId={row.id}
              options={options.data?.data}
            />
          ) : row.workflow?.history.length ? (
            <Card>
              <CardHeader>
                <CardTitle>{t('materials.recordHistory')}</CardTitle>
              </CardHeader>
              <CardContent className='flex flex-col gap-3'>
                {[...row.workflow.history].reverse().map((entry) => (
                  <div key={entry.id} className='border-b pb-3 last:border-0'>
                    <p>
                      {t(
                        kind === 'requests' && entry.transition === 'submit'
                          ? 'materials.flow.submitRequest'
                          : `materials.transitions.${entry.transition}`,
                        {
                          defaultValue: t('materials.updated'),
                        },
                      )}
                    </p>
                    <p className='text-sm text-muted-foreground'>
                      {entry.at
                        ? new Date(entry.at).toLocaleString(i18n.language)
                        : ''}
                    </p>
                    <LongText>{sourceReason(entry.input?.reason)}</LongText>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null
        ) : null}
      </div>
    );
  return full ? (
    <RouteChildPage>
      <PageContainer>
        <BackButton
          to={
            new URLSearchParams(location.search).get('from') === 'overview'
              ? pathFor('skus') + '/overview'
              : undefined
          }
        />
        <PageHeader
          title={row?.name ?? t('materials.detail')}
          actions={
            <>
              {edit}
              {!linkedUnavailable && (
                <Refresh
                  busy={
                    record.isFetching ||
                    options.isFetching ||
                    governanceBusy > 0 ||
                    publicDetail.isFetching
                  }
                  onClick={() => {
                    void cache.invalidateQueries({
                      queryKey: ['material-source', id],
                    });
                    void cache.invalidateQueries({
                      queryKey: ['material-record-history', id],
                    });
                    void cache.invalidateQueries({
                      predicate: (query) =>
                        query.queryKey[1] === 'attachment-metadata' &&
                        query.queryKey[3] === id,
                    });
                    if (!read.isPending) void record.refetch();
                    if (read.can) void options.refetch();
                    if (kind === 'skus' && row?.status === 'active' && !catalog)
                      void publicDetail.refetch();
                  }}
                />
              )}
            </>
          }
        />
        {content}
        <Outlet />
      </PageContainer>
    </RouteChildPage>
  ) : (
    <RouteDrawer
      title={row?.name ?? t('materials.detail')}
      footer={edit}
      closeTo={
        fromSku &&
        /^[a-f0-9-]{36}$/i.test(fromSku) &&
        (kind === 'references' || kind === 'unitRules')
          ? pathFor('skus') + '/' + fromSku
          : undefined
      }
    >
      {content}
      <Outlet />
    </RouteDrawer>
  );
}
