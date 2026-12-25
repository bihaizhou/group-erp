import { FuturesLabel } from './futures.js';
import { useEffect, useRef } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { RecordLink } from '#components/record-link';
import { ListFeedback, ListFeedbackActions } from '#components/list-feedback';
import { resolveListState, useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useLocation } from 'react-router';
import {
  Download,
  MoreHorizontal,
  Plus,
  PackageSearch,
  ArrowDownUp,
} from 'lucide-react';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';
import { businessDate } from '#lib/business-date';
import { formatStockQuantity } from '#lib/stock-quantity';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { Alert, AlertTitle, AlertDescription } from '#components/ui/alert';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '#components/ui/table';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '#components/ui/dropdown-menu';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from '#components/ui/empty';
import { useUrlSearch } from '#hooks/use-url-search';
import {
  requestQueue,
  statusKey,
  queues,
  kindFromPath,
  fields,
  referenceIds,
  statuses,
  canEdit,
  text,
  type Row,
  pageId,
  resourceFor,
} from './model.js';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { useMaterialCan, useMaterialOptions } from './hooks.js';
import {
  ErrorNotice,
  Refresh,
  MaterialSelect,
  OverflowText,
} from './controls.js';
export default function MaterialList() {
  const { t, i18n } = useTranslation(),
    api = useApiClient(),
    location = useLocation(),
    kind = kindFromPath(location.pathname);
  const pageFields = usePageFieldVisibility(pageId(kind));
  const show = (field: string) =>
    pageFields.visible(`materials.${resourceFor(kind)}`, field);
  const read = useMaterialCan(kind, 'read'),
    write = useMaterialCan(kind),
    review = useMaterialCan(kind, 'review'),
    maintain = useMaterialCan('skus'),
    requestMaterial = useMaterialCan('requests'),
    catalog = kind === 'skus' && !read.can;
  const showFutures =
    !catalog && (kind === 'skus' || kind === 'names') && show('futuresSymbol');
  const search = useUrlSearch({ resetParams: ['page'] }),
    searchRef = useRef<HTMLInputElement>(null),
    params = search.searchParams;
  // A saved link must never turn an obsolete classification filter into an
  // unfiltered result. Keep the invalid state explicit until the user clears it.
  const retiredFilter = params.has('categoryId') || params.has('parentId');
  const query = Object.fromEntries(
    [...params].filter(
      ([key, v]) =>
        [
          'q',
          'status',
          'subjectId',
          'skuId',
          'materialNameId',
          'baseUnitId',
          'templateId',
          'unitId',
          'tagId',
          ...(kind === 'skus' && showFutures ? ['futures'] : []),
          'responsiblePositionId',
          'page',
          'orderBy',
        ].includes(key) && v,
    ),
  );
  const matching = kind === 'requests';
  const current =
    params.get('status') ??
    (matching
      ? requestQueue(maintain.can && write.can, review.can) || 'all'
      : '');
  if (matching && (current === 'all' || queues.includes(current))) {
    delete query.status;
    if (current !== 'all') query.queue = current;
  }
  const canRequest = kind === 'skus' && !write.can && requestMaterial.can;
  const data = useQuery({
    retry: false,
    enabled:
      !read.isPending &&
      !retiredFilter &&
      (!matching ||
        !(maintain.isPending || review.isPending || write.isPending)),
    queryKey: [
      'material-list',
      catalog ? 'catalog' : kind,
      current,
      params.toString(),
    ],
    queryFn: ({ signal }) => {
      if (retiredFilter)
        throw new Error(t('materials.retiredFilterDescription'));
      return api.request<{
        data: Row[];
        meta: {
          total: number;
          page: number;
          pageSize: number;
          ambiguous?: boolean;
          nameCandidates?: { id: string; name: string }[];
        };
      }>({ path: `materials/${catalog ? 'catalog' : kind}`, query, signal });
    },
  });
  const rows = data.data?.data ?? [],
    total = data.data?.meta.total ?? 0,
    page = data.data?.meta.page ?? 1;
  const options = useMaterialOptions(
    catalog ? 'catalog' : kind,
    '',
    [
      ...new Set([
        ...rows.flatMap(referenceIds),
        ...referenceIds(Object.fromEntries(params)),
      ]),
    ].slice(0, 100),
    !read.isPending && (catalog || read.can),
  );
  const relatedField =
    kind === 'skus'
      ? { key: 'tagId', source: 'tags' }
      : fields[kind].find((field) => field.type === 'ref' && field.source);
  const relatedValue = relatedField ? (params.get(relatedField.key) ?? '') : '';
  const filtered = Boolean(
    search.search ||
    params.get('status') ||
    params.get('futures') ||
    relatedValue ||
    retiredFilter,
  );
  const listState = resolveListState(data, rows.length, filtered);
  const readable = ['ready', 'empty', 'no-results', 'refresh-failed'].includes(
    listState,
  );
  const ready =
    !retiredFilter && !!data.data && !data.isError && !write.isPending;
  const update = (key: string, value: string) =>
    search.updateParams((p) => {
      if (value) p.set(key, value);
      else p.delete(key);
      if (key !== 'page') p.delete('page');
    });
  useEffect(() => {
    if (data.data && page > 1 && rows.length === 0 && total > 0)
      update('page', String(Math.ceil(total / 20)));
  });
  const clear = () => {
    search.clear((p) => {
      p.delete('status');
      p.delete('futures');
      p.delete('categoryId');
      p.delete('parentId');
      for (const key of [
        'subjectId',
        'skuId',
        'materialNameId',
        'baseUnitId',
        'templateId',
        'unitId',
        'tagId',
        'responsiblePositionId',
      ])
        p.delete(key);
      p.delete('page');
    });
    searchRef.current?.focus();
  };
  const link = (path: string) => ({ pathname: path, search: location.search });
  const newRequestLink = () => {
    const next = new URLSearchParams(location.search);
    if (search.search.trim()) next.set('q', search.search.trim());
    const serialized = next.toString();
    return {
      pathname: 'newRequest',
      search: serialized ? `?${serialized}` : '',
    };
  };
  const canCreate = write.can && kind !== 'requests';
  const add = (
    <Button nativeButton={false} render={<Link to={link('new')} />}>
      <Plus />
      {kind === 'warehouses'
        ? t('materials.addWarehouse')
        : kind === 'skus'
          ? t('materials.createSku')
          : t('materials.create', { kind: t(`materials.kinds.${kind}`) })}
    </Button>
  );
  const refField = fields[kind].find((field) => field.type === 'ref'),
    enumField = fields[kind].find((field) => field.type === 'select');
  const summary = (row: Row) =>
    matching
      ? (show('specification') && text(row.specification)) || '—'
      : kind === 'skus'
        ? !show('attributeValues')
          ? '—'
          : Object.entries(
              (row.attributeValues ?? {}) as Record<string, string>,
            )
              .map(([, value]) => value)
              .join(' · ') || '—'
        : refField
          ? (options.data?.data[
              refField.source ?? text(row.targetKind)
            ]?.rows.find((v) => v.id === row[refField.key])?.name ?? '—')
          : enumField
            ? t(`materials.enums.${text(row[enumField.key])}`)
            : kind === 'templates'
              ? t('materials.attributeCount', {
                  count: Array.isArray(row.fields) ? row.fields.length : 0,
                })
              : '—';
  const baseUnit = (row: Row) =>
    text(row.baseUnitName) ||
    options.data?.data.units?.rows.find((v) => v.id === row.baseUnitId)?.name ||
    '—';
  const tagTarget = (row: Row) => {
    const tk = text(row.targetKind);
    const targetName =
      options.data?.data[tk]?.rows.find((v) => v.id === row.targetId)?.name ??
      '—';
    return tk
      ? `${t(`materials.enums.${tk}`)} · ${targetName}`
      : targetName;
  };
  const warehouseCapacity = (row: Row) => {
    const cap = text(row.capacity).trim();
    if (!cap) return '—';
    const unitName =
      text(row.capacityUnitName) ||
      options.data?.data.units?.rows.find((v) => v.id === row.capacityUnitId)
        ?.name ||
      '';
    const warn = text(row.warnPercent);
    return `${formatStockQuantity(cap, i18n.language)}${unitName ? ` ${unitName}` : ''}${warn ? ` (${warn}%)` : ''}`;
  };
  return (
    <PageContainer>
      <PageHeader
        title={t(`materials.kinds.${kind}`)}
        description={t(
          catalog
            ? 'materials.catalogDescription'
            : `materials.descriptions.${kind}`,
        )}
        actions={
          <>
            {canRequest && ready ? (
              <Button
                variant={write.can ? 'outline' : 'default'}
                nativeButton={false}
                render={<Link to={newRequestLink()} />}
              >
                <Plus />
                {t('materials.requestNew')}
              </Button>
            ) : null}
            {ready && canCreate ? add : null}
            {!retiredFilter ? (
              <Button
                variant='outline'
                size='sm'
                disabled={!rows.length || data.isFetching || data.isError}
                onClick={() => {
                  const csv = buildExcelCsv(
                    rows,
                    [
                      { key: 'code', label: t('materials.fields.code') },
                      { key: 'name', label: t('materials.fields.name') },
                      ...(kind === 'skus'
                        ? [
                            {
                              key: 'attributeValues',
                              label: t('materials.attributes'),
                              value: summary,
                            },
                            {
                              key: 'baseUnitId',
                              label: t('materials.fields.baseUnitId'),
                              value: baseUnit,
                            },
                          ]
                        : []),
                      ...(matching
                        ? [
                            {
                              key: 'specification',
                              label: t('materials.fields.specification'),
                              value: summary,
                            },
                            {
                              key: 'proposedUnit',
                              label: t('materials.fields.proposedUnit'),
                            },
                          ]
                        : []),
                      {
                        key: 'status',
                        label: t('materials.fields.status'),
                        value: (row: Row) => t(statusKey(row)),
                      },
                    ].filter(({ key }) => key === 'name' || show(key)),
                  );
                  downloadCsvFile(
                    `materials-${kind}-${businessDate()}.csv`,
                    csv,
                  );
                }}
              >
                <Download className='size-4' />
                {t('enterprise.print.exportPage')}
              </Button>
            ) : null}
            {!retiredFilter && !data.isError ? (
              <Refresh
                busy={data.isFetching}
                onClick={() => {
                  void data.refetch();
                  void options.refetch();
                }}
              />
            ) : null}
          </>
        }
      />
      <ReadOnlyNotice
        canManage={write.can}
        hint={
          review.can
            ? t('materials.reviewHint')
            : kind === 'skus' && requestMaterial.can
              ? t('materials.requestHint')
              : undefined
        }
      />
      {showFutures && write.can && (
        <p className='text-xs text-muted-foreground'>
          {t('materials.futures.setupHint')}
        </p>
      )}
      {options.isError && !retiredFilter ? (
        <ErrorNotice
          error={options.error}
          retry={() => void options.refetch()}
        />
      ) : null}
      <div className='flex flex-wrap items-end gap-3'>
        <div className='w-full sm:max-w-xs'>
          <Label htmlFor='material-search' className='sr-only'>
            {t('materials.search')}
          </Label>
          <Input
            ref={searchRef}
            id='material-search'
            placeholder={t('materials.search')}
            {...search.inputProps}
          />
        </div>
        {!catalog ? (
          <div className='w-full sm:w-40'>
            <MaterialSelect
              label={t('materials.fields.status')}
              value={current}
              onChange={(v) => update('status', v)}
              items={[
                {
                  value: matching ? 'all' : '',
                  label: t('materials.allStatuses'),
                },
                ...(matching
                  ? queues.map((value) => ({
                      value,
                      label: t('materials.flow.' + value),
                    }))
                  : []),
                ...statuses(kind).map((value) => ({
                  value,
                  label: t(`materials.states.${value}`),
                })),
              ]}
            />
          </div>
        ) : null}
        {relatedField ? (
          <div className='w-full sm:w-48'>
            <MaterialSelect
              label={t(`materials.fields.${relatedField.key}`)}
              value={relatedValue}
              onChange={(value) => update(relatedField.key, value)}
              items={[
                { value: '', label: t('materials.allRelated') },
                ...(
                  options.data?.data[relatedField.source ?? '']?.rows ?? []
                ).map((value) => ({ value: value.id, label: value.name })),
              ]}
            />
          </div>
        ) : null}
        {showFutures && kind === 'skus' && (
          <div className='w-full sm:w-48'>
            <MaterialSelect
              label={t('materials.fields.futuresSymbol')}
              value={params.get('futures') ?? ''}
              onChange={(v) => update('futures', v)}
              items={[
                { value: '', label: t('materials.futures.all') },
                { value: 'unlinked', label: t('materials.futures.unlinked') },
                { value: 'linked', label: t('materials.futures.linked') },
                { value: 'conflict', label: t('materials.futures.conflict') },
              ]}
            />
          </div>
        )}
        {filtered ? (
          <Button variant='ghost' onClick={clear}>
            {t('materials.clear')}
          </Button>
        ) : null}
        {!retiredFilter && data.isError ? (
          <ListFeedbackActions
            state={listState}
            busy={data.isFetching}
            onRetry={() => void data.refetch()}
          />
        ) : null}
        {!retiredFilter && readable ? (
          <span className='text-sm text-muted-foreground'>
            {t('materials.total', { count: total })}
          </span>
        ) : null}
      </div>
      {!retiredFilter && readable && data.data?.meta.nameCandidates?.length ? (
        <p className='text-sm text-muted-foreground'>
          {t('materials.nameCandidates', {
            names: data.data.meta.nameCandidates
              .map((value) => value.name)
              .join('、'),
          })}
        </p>
      ) : null}
      {!retiredFilter &&
      readable &&
      catalog &&
      filtered &&
      data.data?.meta.ambiguous ? (
        <p className='text-sm text-muted-foreground'>
          {t('materials.ambiguous')}
        </p>
      ) : null}
      {retiredFilter ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('materials.retiredFilterTitle')}</AlertTitle>
          <AlertDescription>
            {t('materials.retiredFilterDescription')}
          </AlertDescription>
        </Alert>
      ) : (
        <ListFeedback
          state={listState}
          empty={
            matching ? (
              <Empty className='min-h-48 border border-dashed'>
                <EmptyHeader>
                  <EmptyMedia variant='icon'>
                    <PackageSearch />
                  </EmptyMedia>
                  <EmptyTitle>{t('materials.noResults')}</EmptyTitle>
                  <EmptyDescription>
                    {t('materials.requestsEmptyDescription')}
                  </EmptyDescription>
                </EmptyHeader>
                {current !== 'all' ? (
                  <EmptyContent>
                    <Button
                      variant='outline'
                      onClick={() => update('status', 'all')}
                    >
                      {t('materials.allStatuses')}
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            ) : undefined
          }
        >
          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('materials.fields.name')}</TableHead>
                  {show('code') ? (
                    <TableHead>{t('materials.fields.code')}</TableHead>
                  ) : null}
                  <TableHead>
                    {t(
                      kind === 'skus'
                        ? 'materials.attributes'
                        : matching
                          ? 'materials.fields.specification'
                          : 'materials.related',
                    )}
                  </TableHead>
                  {kind === 'tagLinks' ? (
                    <TableHead>{t('materials.fields.targetId')}</TableHead>
                  ) : null}
                  {kind === 'warehouses' ? (
                    <TableHead>{t('materials.fields.capacity')}</TableHead>
                  ) : null}
                  {showFutures && (
                    <TableHead>{t('materials.fields.futuresSymbol')}</TableHead>
                  )}
                  {kind === 'skus' && show('baseUnitId') ? (
                    <TableHead>{t('materials.fields.baseUnitId')}</TableHead>
                  ) : null}
                  {kind === 'requests' && show('proposedUnit') ? (
                    <TableHead>{t('materials.fields.proposedUnit')}</TableHead>
                  ) : null}
                  {show('status') ? (
                    <TableHead>{t('materials.fields.status')}</TableHead>
                  ) : null}
                  <TableHead
                    aria-sort={
                      (params.get('orderBy') ?? '-updatedAt') === 'updatedAt'
                        ? 'ascending'
                        : 'descending'
                    }
                  >
                    <Button
                      variant='ghost'
                      size='sm'
                      onClick={() =>
                        update(
                          'orderBy',
                          params.get('orderBy') === 'updatedAt'
                            ? '-updatedAt'
                            : 'updatedAt',
                        )
                      }
                    >
                      {t('materials.fields.updatedAt')}
                      <ArrowDownUp />
                      {(params.get('orderBy') ?? '-updatedAt').startsWith('-')
                        ? '↓'
                        : '↑'}
                    </Button>
                  </TableHead>
                  <TableHead>
                    <span className='sr-only'>
                      {t('materials.actionsLabel')}
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      {/* Bound long names so status, code and actions remain scannable; OverflowText reveals only real overflow. */}
                      <RecordLink
                        className='block max-w-64 truncate'
                        to={link(row.id)}
                      >
                        <OverflowText
                          className='block truncate'
                          text={row.name}
                        />
                      </RecordLink>
                      {row.source && (
                        <span className='block text-xs text-muted-foreground'>
                          {t(
                            row.source.kind === 'purchaseRequestLine'
                              ? 'materialSources.sourcePurchase'
                              : 'materialSources.sourceIssue',
                          )}{' '}
                          ·{' '}
                          {t('materials.flow.origin', {
                            code: row.source.documentCode,
                            line: row.source.lineNo,
                            attempt: row.source.attempt,
                          })}
                        </span>
                      )}
                      {showFutures && row.futuresSymbol && (
                        <span className='text-xs text-muted-foreground'>
                          {t('materials.futures.product')}
                        </span>
                      )}
                    </TableCell>
                    {show('code') ? (
                      <TableCell className='whitespace-nowrap'>
                        {row.code}
                      </TableCell>
                    ) : null}
                    <TableCell>
                      {enumField && !refField && kind !== 'skus' ? (
                        <StatusBadge tone='info'>{summary(row)}</StatusBadge>
                      ) : (
                        <OverflowText
                          className='block max-w-64 truncate'
                          text={summary(row)}
                        />
                      )}
                    </TableCell>
                    {kind === 'tagLinks' ? (
                      <TableCell>
                        <OverflowText
                          className='block max-w-64 truncate'
                          text={tagTarget(row)}
                        />
                      </TableCell>
                    ) : null}
                    {kind === 'warehouses' ? (
                      <TableCell className='whitespace-nowrap tabular-nums'>
                        {warehouseCapacity(row)}
                      </TableCell>
                    ) : null}
                    {showFutures && (
                      <TableCell>
                        {row.futuresSymbol ? (
                          write.can && canEdit(kind, row) ? (
                            <Link
                              className='underline-offset-4 hover:underline'
                              aria-label={t('materials.futures.edit', {
                                name: row.name,
                              })}
                              to={link('edit/' + row.id)}
                            >
                              <FuturesLabel info={row.futuresSymbol} />
                            </Link>
                          ) : (
                            <FuturesLabel info={row.futuresSymbol} />
                          )
                        ) : (
                          <span className='text-muted-foreground'>—</span>
                        )}
                      </TableCell>
                    )}
                    {kind === 'skus' && show('baseUnitId') ? (
                      <TableCell className='whitespace-nowrap'>
                        {baseUnit(row)}
                      </TableCell>
                    ) : null}
                    {kind === 'requests' && show('proposedUnit') ? (
                      <TableCell className='whitespace-nowrap'>
                        {text(row.proposedUnit) || '—'}
                      </TableCell>
                    ) : null}
                    {show('status') ? (
                      <TableCell>
                        <StatusBadge
                          tone={
                            row.status === 'active' || row.status === 'resolved'
                              ? 'success'
                              : row.status === 'pending'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {t(statusKey(row))}
                        </StatusBadge>
                      </TableCell>
                    ) : null}
                    <TableCell className='whitespace-nowrap'>
                      {new Date(row.updatedAt).toLocaleString(i18n.language)}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant='ghost'
                              size='icon-sm'
                              aria-label={t('materials.recordActions', {
                                name: row.name,
                              })}
                            />
                          }
                        >
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align='end'
                          className='w-auto min-w-40'
                        >
                          <DropdownMenuItem render={<Link to={link(row.id)} />}>
                            {t('materials.view')}
                          </DropdownMenuItem>
                          {write.can && canEdit(kind, row) ? (
                            <DropdownMenuItem
                              render={<Link to={link(`edit/${row.id}`)} />}
                            >
                              {t('materials.edit')}
                            </DropdownMenuItem>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </ListFeedback>
      )}
      {listState === 'no-results' &&
      kind === 'skus' &&
      !canRequest &&
      !write.can ? (
        <p className='text-sm text-muted-foreground'>
          {t('materials.contactMaintainer')}
        </p>
      ) : null}
      {!retiredFilter && readable && total > 20 ? (
        <div className='flex flex-wrap items-center justify-end gap-2'>
          <Button
            variant='outline'
            disabled={page <= 1 || data.isFetching}
            onClick={() => update('page', String(page - 1))}
          >
            {t('materials.previous')}
          </Button>
          <span className='text-sm'>
            {t('materials.page', { page, pages: Math.ceil(total / 20) })}
          </span>
          <Button
            variant='outline'
            disabled={page * 20 >= total || data.isFetching}
            onClick={() => update('page', String(page + 1))}
          >
            {t('materials.next')}
          </Button>
        </div>
      ) : null}
      <Outlet />
    </PageContainer>
  );
}
