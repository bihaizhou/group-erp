import { useState } from 'react';
import { useApiClient, usePageBreadcrumb } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import { Download, RefreshCw } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Card, CardContent } from '#components/ui/card';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { businessDate } from '#lib/business-date';
import { buildExcelCsv, downloadCsvFile } from '#lib/data-exchange';

interface AuditRow {
  id: string;
  module: string;
  entityType: string;
  entityId: string;
  action: string;
  actorId: string;
  actorName: string;
  summary: string;
  createdAt: string;
}

const MODULES = [
  'finance',
  'sales',
  'organization',
  'permissions',
  'dingtalk',
  'approvals',
] as const;

export default function GlobalAuditCenterPage() {
  const { t, i18n } = useTranslation();
  usePageBreadcrumb([
    { label: t('settings.title'), to: '/settings' },
    { label: t('enterprise.auditCenter.title') },
  ]);
  const api = useApiClient();
  const [moduleFilter, setModuleFilter] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 30;

  const moduleLabel = (value: string) =>
    t(`enterprise.auditCenter.modules.${value}` as never, {
      defaultValue: value,
    });
  const entityLabel = (value: string) =>
    t(`enterprise.auditCenter.entities.${value}` as never, {
      defaultValue: value,
    });
  const actionLabel = (value: string) =>
    t(`enterprise.auditCenter.actions.${value}` as never, {
      defaultValue: value,
    });

  const logs = useQuery({
    retry: false,
    queryKey: ['global-audit-center', moduleFilter, q, page],
    queryFn: ({ signal }) =>
      api.request<{
        data: {
          items: AuditRow[];
          total: number;
          page: number;
          pageSize: number;
        };
      }>({
        path: 'audit-center/logs',
        query: {
          ...(moduleFilter ? { module: moduleFilter } : {}),
          ...(q.trim() ? { q: q.trim() } : {}),
          page,
          pageSize,
        },
        signal,
      }),
  });

  const items = logs.data?.data.items ?? [];
  const total = logs.data?.data.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const handleExport = () => {
    const csv = buildExcelCsv(items, [
      { key: 'createdAt', label: t('enterprise.auditCenter.colTime') },
      {
        key: 'module',
        label: t('enterprise.auditCenter.colModule'),
        value: (row) => moduleLabel(row.module),
      },
      {
        key: 'entityType',
        label: t('enterprise.auditCenter.colEntity'),
        value: (row) => entityLabel(row.entityType),
      },
      { key: 'entityId', label: 'ID' },
      {
        key: 'action',
        label: t('enterprise.auditCenter.colAction'),
        value: (row) => actionLabel(row.action),
      },
      { key: 'actorName', label: t('enterprise.auditCenter.colActor') },
      { key: 'summary', label: t('enterprise.auditCenter.colSummary') },
    ]);
    downloadCsvFile(`erp-audit-logs-${businessDate()}.csv`, csv);
  };

  return (
    <PageContainer className='space-y-4'>
      <PageHeader
        title={t('enterprise.auditCenter.title')}
        description={t('enterprise.auditCenter.description')}
        actions={
          <div className='flex items-center gap-2'>
            <Button
              size='sm'
              variant='outline'
              onClick={() => void logs.refetch()}
            >
              <RefreshCw
                className={`size-3.5 ${logs.isFetching ? 'animate-spin' : ''}`}
              />
              {t('dashboard.refresh')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={items.length === 0}
              onClick={handleExport}
            >
              <Download className='size-3.5' />
              {t('enterprise.print.exportExcel')}
            </Button>
          </div>
        }
      />

      <div className='flex flex-wrap items-center gap-3'>
        <select
          value={moduleFilter}
          onChange={(e) => {
            setModuleFilter(e.target.value);
            setPage(1);
          }}
          className={`${nativeSelectClass} w-full sm:w-44`}
        >
          <option value=''>{t('enterprise.auditCenter.allModules')}</option>
          {MODULES.map((m) => (
            <option key={m} value={m}>
              {moduleLabel(m)}
            </option>
          ))}
        </select>
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder={t('enterprise.auditCenter.searchPlaceholder')}
          className='w-full sm:max-w-sm'
        />
      </div>

      <Card>
        <CardContent className='overflow-x-auto p-0'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('enterprise.auditCenter.colTime')}</TableHead>
                <TableHead>{t('enterprise.auditCenter.colModule')}</TableHead>
                <TableHead>{t('enterprise.auditCenter.colEntity')}</TableHead>
                <TableHead>{t('enterprise.auditCenter.colAction')}</TableHead>
                <TableHead>{t('enterprise.auditCenter.colActor')}</TableHead>
                <TableHead>{t('enterprise.auditCenter.colSummary')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className='py-8 text-center text-muted-foreground'
                  >
                    {t('enterprise.auditCenter.empty')}
                  </TableCell>
                </TableRow>
              ) : (
                items.map((row) => (
                  <TableRow key={`${row.module}:${row.id}`}>
                    <TableCell className='whitespace-nowrap text-xs'>
                      {row.createdAt
                        ? new Date(row.createdAt).toLocaleString(i18n.language)
                        : '—'}
                    </TableCell>
                    <TableCell className='whitespace-nowrap'>
                      <StatusBadge tone='info'>
                        {moduleLabel(row.module)}
                      </StatusBadge>
                    </TableCell>
                    <TableCell className='whitespace-nowrap text-xs'>
                      <div className='font-medium text-foreground'>
                        {entityLabel(row.entityType)}
                      </div>
                      {row.entityId ? (
                        <div className='font-mono text-[11px] text-muted-foreground'>
                          {row.entityId.slice(0, 12)}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className='whitespace-nowrap text-xs font-medium'>
                      {actionLabel(row.action)}
                    </TableCell>
                    <TableCell className='whitespace-nowrap text-sm'>
                      {row.actorName}
                    </TableCell>
                    <TableCell
                      className='min-w-[16rem] max-w-xl whitespace-normal break-words text-sm leading-5 text-muted-foreground'
                      title={row.summary || undefined}
                    >
                      {row.summary || '—'}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>

          {total > pageSize ? (
            <div className='flex items-center justify-between border-t px-4 py-2.5 text-sm'>
              <span className='text-muted-foreground'>
                {t('common.pageSummary', { page, pages, total })}
              </span>
              <div className='flex items-center gap-2'>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t('common.prevPage')}
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={page >= pages}
                  onClick={() => setPage((p) => Math.min(pages, p + 1))}
                >
                  {t('common.nextPage')}
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
