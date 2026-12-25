import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { Checkbox } from '#components/ui/checkbox';
import { Button } from '#components/ui/button';
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from '#components/ui/table';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import { DateRangePicker } from '#components/date-picker';
import { useUrlSearch } from '#hooks/use-url-search';
import { ui, usePurchaseQuery } from './hooks.js';
import {
  ErrorNotice,
  Loading,
  Pagination,
  PurchaseSelect,
  RefreshButton,
} from './controls.js';
import { rootPath, type Choice, type MergeGroup, type Page } from './model.js';

const dateValue = (value: string | null) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? value! : '';

export function MergePanel({
  enabled,
  companies,
  businessDate,
}: {
  enabled: boolean;
  companies: Choice[];
  businessDate?: string;
}) {
  const { t, i18n } = useTranslation();
  const { can: canCreateOrder } = useCan({
    resource: { type: 'composite', id: 'procurement.orders' },
    action: 'create',
  });
  const { searchParams: params, updateParams } = useUrlSearch({
    resetParams: ['mergePage'],
  });
  const company = params.get('mergeCompany') ?? '',
    page = Math.max(1, Math.trunc(Number(params.get('mergePage'))) || 1),
    pageSize =
      [20, 50, 100].find(
        (value) => String(value) === params.get('mergePageSize'),
      ) ?? 20,
    from = dateValue(params.get('mergeFrom')),
    to = dateValue(params.get('mergeTo')),
    query = {
      ...(company ? { subjectId: company } : {}),
      page,
      pageSize,
      ...(from ? { neededFrom: from } : {}),
      ...(to ? { neededTo: to } : {}),
    },
    result = usePurchaseQuery<Page<MergeGroup>>('merge', query, enabled);
  const total = result.data?.meta.total ?? 0,
    rows = useMemo(() => result.data?.data ?? [], [result.data?.data]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const validSelected = useMemo(() => {
    const present = new Set(rows.map((r) => r.key));
    return selectedKeys.filter((k) => present.has(k));
  }, [rows, selectedKeys]);
  const selectedSources = useMemo(
    () =>
      rows
        .filter((g) => validSelected.includes(g.key))
        .flatMap((g) => g.sources),
    [rows, validSelected],
  );
  const selectedRequestIds = useMemo(
    () => [...new Set(selectedSources.map((s) => s.requestId).filter(Boolean))],
    [selectedSources],
  );
  const selectedCompanyIds = useMemo(
    () => [...new Set(selectedSources.map((s) => s.subjectId).filter(Boolean))],
    [selectedSources],
  );
  const selectedLines = [
    ...new Set(selectedSources.map((source) => source.lineId)),
  ];
  const unconfirmed = rows.some(
    (group) => validSelected.includes(group.key) && group.kind !== 'known',
  );
  const blocked =
    unconfirmed || selectedLines.length > 100 || !selectedLines.length;
  const multiCompanyConflict = selectedCompanyIds.length > 1;
  const targetSubjectId = company || selectedCompanyIds[0] || '';
  const allOnPageSelected =
    rows.length > 0 && validSelected.length === rows.length;
  const toggleGroup = (key: string, checked: boolean) => {
    setSelectedKeys((cur) =>
      checked ? [...new Set([...cur, key])] : cur.filter((k) => k !== key),
    );
  };
  const toggleAll = (checked: boolean) => {
    setSelectedKeys(checked ? rows.map((r) => r.key) : []);
  };
  const createPoUrl = (() => {
    const sp = new URLSearchParams();
    if (targetSubjectId) sp.set('subjectId', targetSubjectId);
    if (selectedRequestIds.length > 0 && !multiCompanyConflict) {
      sp.set('requestIds', selectedRequestIds.join(','));
      sp.set('requestLineIds', selectedLines.join(','));
    }
    const qs = sp.toString();
    return `/functions/procurement/orders/new${qs ? `?${qs}` : ''}`;
  })();
  const update = (name: string, value: string) =>
    updateParams((next) => {
      if (value) next.set(name, value);
      else next.delete(name);
      next.delete('mergePage');
    });
  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-wrap items-end gap-3'>
        <div className='w-full sm:w-48'>
          <PurchaseSelect
            label={t(ui('company'))}
            value={company || 'all'}
            items={[
              { value: 'all', label: t(ui('allCompanies')) },
              ...companies.map((item) => ({
                value: item.id,
                label: [item.code, item.name].filter(Boolean).join(' · '),
              })),
            ]}
            onChange={(value) =>
              update('mergeCompany', value === 'all' ? '' : value)
            }
          />
        </div>
        <DateRangePicker
          from={from}
          to={to}
          businessDate={businessDate}
          onChange={(nextFrom, nextTo) =>
            updateParams((next) => {
              for (const [name, value] of [
                ['mergeFrom', nextFrom],
                ['mergeTo', nextTo],
              ] as const) {
                if (value) next.set(name, value);
                else next.delete(name);
              }
              next.delete('mergePage');
            })
          }
        />
        <RefreshButton
          busy={result.isFetching}
          onClick={() => void result.refetch()}
        />
        {canCreateOrder ? (
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              disabled={multiCompanyConflict || blocked}
              nativeButton={false}
              render={<Link to={createPoUrl} />}
            >
              {selectedRequestIds.length > 0 && !multiCompanyConflict
                ? t(ui('mergeCreatePoSelected'), {
                    count: selectedRequestIds.length,
                  })
                : t(ui('mergeCreatePo'))}
            </Button>
            {unconfirmed || selectedLines.length > 100 ? (
              <span role='alert' className='text-xs text-destructive'>
                {t(ui(unconfirmed ? 'mergeNeedMaterial' : 'mergeTooMany'))}
              </span>
            ) : null}
            {multiCompanyConflict ? (
              <span className='text-xs text-destructive'>
                {t(ui('mergeSelectSingleCompany'))}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {result.error ? (
        <ErrorNotice error={result.error} retry={() => void result.refetch()} />
      ) : null}
      {result.isPending ? (
        <Loading kind='table' />
      ) : (
        <div className='overflow-hidden rounded-lg border'>
          <Table>
            <TableHeader>
              <TableRow>
                {canCreateOrder ? (
                  <TableHead className='w-10'>
                    <Checkbox
                      checked={allOnPageSelected}
                      aria-label={t(ui('mergeSelectAll'))}
                      onCheckedChange={(checked) => toggleAll(Boolean(checked))}
                    />
                  </TableHead>
                ) : null}
                <TableHead>{t(ui('mergeMaterial'))}</TableHead>
                <TableHead className='w-20'>{t(ui('mergeUnit'))}</TableHead>
                <TableHead className='w-32 text-right'>
                  {t(ui('mergeQuantity'))}
                </TableHead>
                <TableHead className='w-40'>{t(ui('mergeSources'))}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length ? (
                rows.map((group) => (
                  <TableRow key={group.key}>
                    {canCreateOrder ? (
                      <TableCell>
                        <Checkbox
                          checked={validSelected.includes(group.key)}
                          aria-label={group.material.name}
                          onCheckedChange={(checked) =>
                            toggleGroup(group.key, Boolean(checked))
                          }
                        />
                      </TableCell>
                    ) : null}
                    <TableCell>
                      <div className='font-medium'>{group.material.name}</div>
                      <div className='text-xs text-muted-foreground'>
                        {[group.material.code, group.material.specification]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </div>
                    </TableCell>
                    <TableCell>{group.material.unitName}</TableCell>
                    <TableCell className='text-right font-medium tabular-nums'>
                      {group.quantity} {group.material.unitName}
                    </TableCell>
                    <TableCell>
                      <Collapsible>
                        <CollapsibleTrigger
                          render={
                            <Button variant='link' size='sm' className='px-0' />
                          }
                        >
                          {t(ui('mergeSourceCount'), {
                            count: group.sources.length,
                          })}
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <ul className='mt-2 grid gap-1 text-sm'>
                            {group.sources.map((source) => (
                              <li key={source.lineId}>
                                <Link
                                  className='font-medium text-primary underline-offset-4 hover:underline'
                                  to={`${rootPath}/${source.requestId}?subjectId=${source.subjectId}`}
                                >
                                  {source.requestCode}
                                </Link>{' '}
                                <span className='text-muted-foreground'>
                                  {source.companyName}
                                </span>
                                {' · '}
                                {source.requestedQuantity}{' '}
                                {source.requestedUnit}
                                {source.neededOn
                                  ? ` · ${new Date(
                                      `${source.neededOn}T12:00:00`,
                                    ).toLocaleDateString(i18n.language)}`
                                  : ''}
                              </li>
                            ))}
                          </ul>
                        </CollapsibleContent>
                      </Collapsible>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={canCreateOrder ? 5 : 4}
                    className='h-24 text-center text-muted-foreground'
                  >
                    {t(ui('mergeEmpty'))}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='w-full sm:w-44'>
          <PurchaseSelect
            label={t(ui('perPage'), { size: pageSize })}
            value={String(pageSize)}
            items={[20, 50, 100].map((size) => ({
              value: String(size),
              label: t(ui('perPage'), { size }),
            }))}
            onChange={(value) => update('mergePageSize', value)}
          />
        </div>
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          busy={result.isFetching}
          onPage={(next) =>
            updateParams((current) => current.set('mergePage', String(next)))
          }
        />
      </div>
    </div>
  );
}
