import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Pencil, Plus } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { useSettingsAccess } from '#hooks/use-settings-access';
import { businessDate } from '#hooks/business-date';
import { operationsErrorKey } from './errors.js';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import type {
  OperationsIssue,
  OperationsIssuePage,
  OperationsOptions,
} from './model.js';
import { nativeSelectClass } from '#components/native-controls';
import {
  OperationsIssueAttachments,
  OperationsIssueAttachmentsInline,
} from './issue-attachments.js';

const today = () => businessDate();
const severityTone = (severity: string) =>
  severity === 'high' ? 'warning' : severity === 'medium' ? 'info' : 'neutral';
const statusTone = (status: string) =>
  status === 'closed'
    ? 'success'
    : status === 'in_progress'
      ? 'info'
      : 'warning';
const addDaysYmd = (ymd: string, days: number): string => {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return d.toISOString().slice(0, 10);
};
const suggestedDueAtBySeverity = (severity: string, baseDate = today()) =>
  addDaysYmd(baseDate, severity === 'high' ? 2 : severity === 'medium' ? 5 : 7);
const emptyForm = () => ({
  sourceType: 'other',
  title: '',
  description: '',
  severity: 'medium',
  ownerId: '',
  ownerName: '',
  dueAt: suggestedDueAtBySeverity('medium'),
  businessDate: today(),
});

export default function OperationsIssuesPage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const pageFields = usePageFieldVisibility('operations-issues');
  const showField = (field: string) =>
    pageFields.visible('operations.issue', field);
  const optionalColumns = [
    'businessDate',
    'sourceType',
    'severity',
    'ownerName',
    'dueAt',
    'status',
  ] as const;
  const columnCount =
    9 - optionalColumns.filter((field) => !showField(field)).length;
  const [params] = useSearchParams(),
    subjectId = params.get('subjectId') ?? '';
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [closing, setClosing] = useState<OperationsIssue | null>(null);
  const [editing, setEditing] = useState<OperationsIssue | null>(null);
  const [detail, setDetail] = useState<OperationsIssue | null>(null);
  const [editForm, setEditForm] = useState(() => ({
    severity: 'medium',
    ownerId: '',
    ownerName: '',
    dueAt: today(),
  }));
  const [resolution, setResolution] = useState('');
  const list = useQuery({
    retry: false,
    queryKey: ['operations-issues', subjectId, status, page],
    queryFn: ({ signal }) =>
      api.request<{ data: OperationsIssuePage }>({
        path: 'operations/issues',
        query: {
          ...(subjectId ? { subjectId: subjectId } : {}),
          ...(status ? { status } : {}),
          page,
          pageSize: 20,
        },
        signal,
      }),
  });
  const options = useQuery({
    retry: false,
    enabled: open || Boolean(editing),
    queryKey: ['operations-options'],
    queryFn: ({ signal }) =>
      api.request<{ data: OperationsOptions }>({
        path: 'operations/options',
        signal,
      }),
  });
  const positions = (options.data?.data.positions ?? []).filter(
    (position) => position.subjectId === subjectId,
  );
  const ownerPlaceholder = options.isFetching
    ? t('operations.loading')
    : options.isError
      ? t('operations.loadFailed')
      : positions.length
        ? t('operations.issueOwnerPlaceholder')
        : t('operations.issueOwnerEmpty');
  const retryOwners = options.isError ? (
    <Button
      type='button'
      variant='outline'
      disabled={options.isFetching}
      onClick={() => void options.refetch()}
    >
      {t('operations.retry')}
    </Button>
  ) : null;
  const effectiveOwnerId =
    form.ownerId || (positions.length > 0 ? positions[0].id : '');
  const effectiveOwnerName =
    form.ownerName || (positions.length > 0 ? positions[0].name : '');
  const todayStr = today();
  const create = useMutation({
    mutationFn: () =>
      api.request({
        path: 'operations/issues',
        method: 'POST',
        json: {
          sourceType: form.sourceType,
          title: form.title,
          description: form.description,
          severity: form.severity,
          businessDate: form.businessDate,
          subjectId,
          dueAt: form.dueAt,
          ownerName: effectiveOwnerName,
          ...(effectiveOwnerId ? { ownerId: effectiveOwnerId } : {}),
        },
      }),
    onSuccess: () => {
      setOpen(false);
      setForm(emptyForm());
      void queryClient.invalidateQueries({ queryKey: ['operations-issues'] });
      void queryClient.invalidateQueries({ queryKey: ['operations-overview'] });
    },
  });
  const update = useMutation({
    mutationFn: (input: {
      id: string;
      version: number;
      status?: string;
      resolution?: string;
      severity?: string;
      ownerId?: string;
      ownerName?: string;
      dueAt?: string;
    }) =>
      api.request({
        path: `operations/issues/${input.id}`,
        method: 'PATCH',
        json: {
          version: input.version,
          ...(input.status ? { status: input.status } : {}),
          ...(input.resolution !== undefined
            ? { resolution: input.resolution }
            : {}),
          ...(input.severity ? { severity: input.severity } : {}),
          ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
          ...(input.ownerName ? { ownerName: input.ownerName } : {}),
          ...(input.dueAt ? { dueAt: input.dueAt } : {}),
        },
      }),
    onSuccess: () => {
      setClosing(null);
      setEditing(null);
      setResolution('');
      void queryClient.invalidateQueries({ queryKey: ['operations-issues'] });
      void queryClient.invalidateQueries({ queryKey: ['operations-overview'] });
    },
  });
  const result = list.data?.data;
  const access = useSettingsAccess('operations');
  const error = create.error ?? update.error ?? list.error;
  const openEdit = (issue: OperationsIssue) => {
    setEditing(issue);
    setEditForm({
      severity: issue.severity,
      ownerId: issue.ownerId ?? '',
      ownerName: issue.ownerName,
      dueAt: issue.dueAt,
    });
  };
  const editPosition = positions.find(
    (position) => position.id === editForm.ownerId,
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('operations.issues')}
        description={t('operations.issuesDescription')}
        actions={
          access.canManage ? (
            <Button size='sm' onClick={() => setOpen(true)}>
              <Plus className='mr-2 size-4' />
              {t('operations.issueCreate')}
            </Button>
          ) : null
        }
      />
      <ReadOnlyNotice
        canManage={access.canManage}
        canApprove={access.canApprove}
      />
      <div className='flex flex-wrap items-end gap-3'>
        <label className='grid gap-1 text-sm'>
          <span className='text-muted-foreground'>
            {t('operations.issueStatusLabel')}
          </span>
          <select
            className={nativeSelectClass}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('operations.issueAllStatuses')}</option>
            {(['open', 'in_progress', 'closed'] as const).map((value) => (
              <option key={value} value={value}>
                {t(`operations.issueStatus.${value}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!status ? (
        <p className='text-sm text-muted-foreground'>
          {t('operations.issuesClosedHint')}
        </p>
      ) : null}
      {error ? (
        <p className='text-sm text-destructive'>
          {t(`operations.error.${operationsErrorKey(error)}`)}
        </p>
      ) : null}
      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('operations.issueCode')}</TableHead>
              <TableHead>{t('operations.issueTitle')}</TableHead>
              {showField('businessDate') ? (
                <TableHead>{t('operations.issueBusinessDate')}</TableHead>
              ) : null}
              {showField('sourceType') ? (
                <TableHead>{t('operations.issueSourceLabel')}</TableHead>
              ) : null}
              {showField('severity') ? (
                <TableHead>{t('operations.issueSeverityLabel')}</TableHead>
              ) : null}
              {showField('ownerName') ? (
                <TableHead>{t('operations.issueOwner')}</TableHead>
              ) : null}
              {showField('dueAt') ? (
                <TableHead>{t('operations.issueDue')}</TableHead>
              ) : null}
              {showField('status') ? (
                <TableHead>{t('operations.issueStatusLabel')}</TableHead>
              ) : null}
              <TableHead>{t('operations.issueAction')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(result?.items ?? []).map((issue) => {
              const isOverdue =
                issue.status !== 'closed' &&
                Boolean(issue.dueAt) &&
                issue.dueAt < todayStr;
              return (
                <TableRow key={issue.id}>
                  <TableCell className='whitespace-nowrap font-mono text-xs'>
                    <button
                      type='button'
                      className='text-primary hover:underline'
                      onClick={() => setDetail(issue)}
                    >
                      {issue.code}
                    </button>
                  </TableCell>
                  <TableCell
                    className='min-w-48 max-w-72 whitespace-normal'
                    title={issue.title}
                  >
                    <button
                      type='button'
                      className='line-clamp-2 text-left font-medium hover:text-primary hover:underline'
                      onClick={() => setDetail(issue)}
                    >
                      {issue.title}
                    </button>
                  </TableCell>
                  {showField('businessDate') ? (
                    <TableCell>{issue.businessDate ?? '—'}</TableCell>
                  ) : null}
                  {showField('sourceType') ? (
                    <TableCell>
                      {t(`operations.issueSource.${issue.sourceType}`)}
                    </TableCell>
                  ) : null}
                  {showField('severity') ? (
                    <TableCell>
                      <StatusBadge
                        tone={severityTone(issue.severity)}
                        size='sm'
                      >
                        {t(`operations.issueSeverity.${issue.severity}`)}
                      </StatusBadge>
                    </TableCell>
                  ) : null}
                  {showField('ownerName') ? (
                    <TableCell>{issue.ownerName}</TableCell>
                  ) : null}
                  {showField('dueAt') ? (
                    <TableCell
                      className={
                        isOverdue ? 'font-medium text-destructive' : undefined
                      }
                    >
                      {issue.dueAt}
                    </TableCell>
                  ) : null}
                  {showField('status') ? (
                    <TableCell>
                      <StatusBadge tone={statusTone(issue.status)} size='sm'>
                        {t(`operations.issueStatus.${issue.status}`)}
                      </StatusBadge>
                    </TableCell>
                  ) : null}
                  <TableCell>
                    <div className='flex flex-wrap items-center gap-2'>
                      <Button
                        variant='ghost'
                        size='sm'
                        onClick={() => setDetail(issue)}
                      >
                        <Eye className='mr-1 size-3.5' />
                        {t('operations.issueDetail')}
                      </Button>
                      <OperationsIssueAttachments
                        issueId={issue.id}
                        canWrite={access.canManage}
                      />
                      {!access.canManage || issue.status === 'closed' ? null : (
                        <div className='flex flex-wrap gap-2'>
                          <Button
                            variant='outline'
                            size='sm'
                            disabled={update.isPending}
                            onClick={() => openEdit(issue)}
                          >
                            <Pencil className='mr-1 size-3.5' />
                            {t('operations.issueEdit')}
                          </Button>
                          {issue.status === 'open' ? (
                            <Button
                              variant='outline'
                              size='sm'
                              disabled={update.isPending}
                              onClick={() =>
                                update.mutate({
                                  id: issue.id,
                                  version: issue.version,
                                  status: 'in_progress',
                                })
                              }
                            >
                              {t('operations.issueStart')}
                            </Button>
                          ) : null}
                          <Button
                            variant='outline'
                            size='sm'
                            onClick={() => setClosing(issue)}
                          >
                            {t('operations.issueClose')}
                          </Button>
                        </div>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
            {result && result.items.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columnCount}
                  className='py-8 text-center text-muted-foreground'
                >
                  {t('operations.issuesEmpty')}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      {result && result.total > 0 ? (
        <div className='flex items-center justify-end gap-2 text-sm'>
          <span className='text-muted-foreground'>
            {t('operations.issuesPagination', {
              page,
              pages: Math.ceil(result.total / result.pageSize),
              total: result.total,
            })}
          </span>
          {result.total > result.pageSize ? (
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage((value) => value - 1)}
            >
              {t('operations.previous')}
            </Button>
          ) : null}
          {result.total > result.pageSize ? (
            <Button
              variant='outline'
              size='sm'
              disabled={page >= Math.ceil(result.total / result.pageSize)}
              onClick={() => setPage((value) => value + 1)}
            >
              {t('operations.next')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('operations.issueCreate')}</DialogTitle>
            <DialogDescription>
              {t('operations.issueCreateDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span>{t('operations.issueTitle')}</span>
              <Input
                value={form.title}
                onChange={(event) =>
                  setForm({ ...form, title: event.target.value })
                }
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('operations.issueDescription')}</span>
              <Textarea
                value={form.description}
                onChange={(event) =>
                  setForm({ ...form, description: event.target.value })
                }
              />
            </label>
            <div className='grid gap-3 sm:grid-cols-2'>
              {showField('sourceType') ? (
                <label className='grid gap-1 text-sm'>
                  <span>{t('operations.issueSourceLabel')}</span>
                  <select
                    className={nativeSelectClass}
                    value={form.sourceType}
                    onChange={(event) =>
                      setForm({ ...form, sourceType: event.target.value })
                    }
                  >
                    {(
                      [
                        'production',
                        'warehouse',
                        'sales',
                        'procurement',
                        'people',
                        'hse',
                        'other',
                      ] as const
                    ).map((value) => (
                      <option key={value} value={value}>
                        {t(`operations.issueSource.${value}`)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {showField('severity') ? (
                <label className='grid gap-1 text-sm'>
                  <span>{t('operations.issueSeverityLabel')}</span>
                  <select
                    className={nativeSelectClass}
                    value={form.severity}
                    onChange={(event) => {
                      const nextSeverity = event.target.value;
                      setForm((current) => {
                        const prevSuggested = suggestedDueAtBySeverity(
                          current.severity,
                          current.businessDate,
                        );
                        const shouldUpdateDue =
                          !current.dueAt || current.dueAt === prevSuggested;
                        return {
                          ...current,
                          severity: nextSeverity,
                          ...(shouldUpdateDue
                            ? {
                                dueAt: suggestedDueAtBySeverity(
                                  nextSeverity,
                                  current.businessDate,
                                ),
                              }
                            : {}),
                        };
                      });
                    }}
                  >
                    {(['low', 'medium', 'high'] as const).map((value) => (
                      <option key={value} value={value}>
                        {t(`operations.issueSeverity.${value}`)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className='grid gap-1 text-sm'>
                <span>{t('operations.issueOwner')}</span>
                <select
                  className={nativeSelectClass}
                  disabled={options.isFetching || options.isError}
                  value={effectiveOwnerId}
                  onChange={(event) => {
                    const position = positions.find(
                      (item) => item.id === event.target.value,
                    );
                    setForm({
                      ...form,
                      ownerId: event.target.value,
                      ownerName: position?.name ?? '',
                    });
                  }}
                >
                  <option value=''>{ownerPlaceholder}</option>
                  {positions.map((position) => (
                    <option key={position.id} value={position.id}>
                      {position.name}
                    </option>
                  ))}
                </select>
              </label>
              {retryOwners}
              {showField('businessDate') ? (
                <label className='grid gap-1 text-sm'>
                  <span>{t('operations.issueBusinessDate')}</span>
                  <Input
                    type='date'
                    value={form.businessDate}
                    onChange={(event) =>
                      setForm({ ...form, businessDate: event.target.value })
                    }
                  />
                </label>
              ) : null}
              {showField('dueAt') ? (
                <label className='grid gap-1 text-sm'>
                  <span>{t('operations.issueDue')}</span>
                  <Input
                    type='date'
                    value={form.dueAt}
                    onChange={(event) =>
                      setForm({ ...form, dueAt: event.target.value })
                    }
                  />
                </label>
              ) : null}
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setOpen(false)}>
              {t('operations.cancel')}
            </Button>
            <Button
              disabled={
                create.isPending ||
                options.isFetching ||
                options.isError ||
                !subjectId ||
                !form.title.trim() ||
                !form.description.trim() ||
                !effectiveOwnerId ||
                !effectiveOwnerName.trim()
              }
              onClick={() => create.mutate()}
            >
              {t('operations.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(editing)}
        onOpenChange={(value) => !value && setEditing(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('operations.issueEditTitle')}</DialogTitle>
            <DialogDescription>{editing?.title}</DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span>{t('operations.issueOwner')}</span>
              <select
                className={nativeSelectClass}
                disabled={options.isFetching || options.isError}
                value={editForm.ownerId}
                onChange={(event) => {
                  const position = positions.find(
                    (item) => item.id === event.target.value,
                  );
                  setEditForm({
                    ...editForm,
                    ownerId: event.target.value,
                    ownerName: position?.name ?? editForm.ownerName,
                  });
                }}
              >
                <option value=''>{ownerPlaceholder}</option>
                {positions.map((position) => (
                  <option key={position.id} value={position.id}>
                    {position.name}
                  </option>
                ))}
              </select>
            </label>
            {retryOwners}
            {showField('severity') || showField('dueAt') ? (
              <div className='grid gap-3 sm:grid-cols-2'>
                {showField('severity') ? (
                  <label className='grid gap-1 text-sm'>
                    <span>{t('operations.issueSeverityLabel')}</span>
                    <select
                      className={nativeSelectClass}
                      value={editForm.severity}
                      onChange={(event) =>
                        setEditForm({
                          ...editForm,
                          severity: event.target.value,
                        })
                      }
                    >
                      {(['low', 'medium', 'high'] as const).map((value) => (
                        <option key={value} value={value}>
                          {t(`operations.issueSeverity.${value}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {showField('dueAt') ? (
                  <label className='grid gap-1 text-sm'>
                    <span>{t('operations.issueDue')}</span>
                    <Input
                      type='date'
                      value={editForm.dueAt}
                      onChange={(event) =>
                        setEditForm({ ...editForm, dueAt: event.target.value })
                      }
                    />
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setEditing(null)}>
              {t('operations.cancel')}
            </Button>
            <Button
              disabled={update.isPending || !editing}
              onClick={() => {
                if (!editing) return;
                update.mutate({
                  id: editing.id,
                  version: editing.version,
                  severity: editForm.severity,
                  dueAt: editForm.dueAt,
                  ...(editForm.ownerId
                    ? {
                        ownerId: editForm.ownerId,
                        ownerName: editPosition?.name ?? editForm.ownerName,
                      }
                    : {}),
                });
              }}
            >
              {t('operations.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(closing)}
        onOpenChange={(value) => !value && setClosing(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('operations.issueClose')}</DialogTitle>
            <DialogDescription>{closing?.title}</DialogDescription>
          </DialogHeader>
          <Textarea
            value={resolution}
            placeholder={t('operations.issueResolution')}
            onChange={(event) => setResolution(event.target.value)}
          />
          <DialogFooter>
            <Button variant='outline' onClick={() => setClosing(null)}>
              {t('operations.cancel')}
            </Button>
            <Button
              disabled={update.isPending || !resolution.trim() || !closing}
              onClick={() => {
                if (!closing) return;
                update.mutate({
                  id: closing.id,
                  version: closing.version,
                  status: 'closed',
                  resolution,
                });
              }}
            >
              {t('operations.issueClose')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(detail)}
        onOpenChange={(value) => !value && setDetail(null)}
      >
        <DialogContent className='flex max-h-[85vh] flex-col overflow-hidden sm:max-w-2xl'>
          <DialogHeader className='shrink-0'>
            <DialogTitle className='flex flex-wrap items-center gap-2'>
              <span className='font-mono text-xs text-muted-foreground'>
                {detail?.code}
              </span>
              <span>{detail?.title ?? t('operations.issueDetailTitle')}</span>
            </DialogTitle>
            <DialogDescription className='flex flex-wrap items-center gap-2 pt-1'>
              {detail ? (
                <>
                  <StatusBadge tone={statusTone(detail.status)} size='sm'>
                    {t(`operations.issueStatus.${detail.status}`)}
                  </StatusBadge>
                  <StatusBadge tone={severityTone(detail.severity)} size='sm'>
                    {t(`operations.issueSeverity.${detail.severity}`)}
                  </StatusBadge>
                  {detail.status !== 'closed' &&
                  detail.dueAt &&
                  detail.dueAt < todayStr ? (
                    <StatusBadge tone='warning' size='sm'>
                      {t('operations.issueOverdueTag')}
                    </StatusBadge>
                  ) : null}
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          {detail ? (
            <div className='min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 text-sm'>
              <div className='grid gap-3 rounded-md border bg-muted/30 p-3 sm:grid-cols-2'>
                <div>
                  <div className='text-xs text-muted-foreground'>
                    {t('operations.issueOwner')}
                  </div>
                  <div className='font-medium'>{detail.ownerName || '—'}</div>
                </div>
                <div>
                  <div className='text-xs text-muted-foreground'>
                    {t('operations.issueSourceLabel')}
                  </div>
                  <div className='font-medium'>
                    {t(`operations.issueSource.${detail.sourceType}`)}
                    {detail.sourceId ? (
                      <span className='ml-1.5 font-mono text-xs text-muted-foreground'>
                        ({detail.sourceId})
                      </span>
                    ) : null}
                  </div>
                </div>
                <div>
                  <div className='text-xs text-muted-foreground'>
                    {t('operations.issueBusinessDate')}
                  </div>
                  <div className='font-medium'>
                    {detail.businessDate ?? '—'}
                  </div>
                </div>
                <div>
                  <div className='text-xs text-muted-foreground'>
                    {t('operations.issueDue')}
                  </div>
                  <div
                    className={
                      detail.status !== 'closed' &&
                      detail.dueAt &&
                      detail.dueAt < todayStr
                        ? 'font-medium text-destructive'
                        : 'font-medium'
                    }
                  >
                    {detail.dueAt || '—'}
                  </div>
                </div>
                {detail.closedAt ? (
                  <div className='sm:col-span-2'>
                    <div className='text-xs text-muted-foreground'>
                      {t('operations.issueClosedAt')}
                    </div>
                    <div className='font-medium'>{detail.closedAt}</div>
                  </div>
                ) : null}
              </div>
              <div className='space-y-1 rounded-md border p-3'>
                <div className='text-xs font-medium text-muted-foreground'>
                  {t('operations.issueDescription')}
                </div>
                <p className='whitespace-pre-wrap'>
                  {detail.description || '—'}
                </p>
              </div>
              {detail.resolution ? (
                <div className='space-y-1 rounded-md border p-3'>
                  <div className='text-xs font-medium text-muted-foreground'>
                    {t('operations.issueResolution')}
                  </div>
                  <p className='whitespace-pre-wrap'>{detail.resolution}</p>
                </div>
              ) : null}
              <OperationsIssueAttachmentsInline
                issueId={detail.id}
                canWrite={access.canManage}
              />
            </div>
          ) : null}
          <DialogFooter className='shrink-0 border-t pt-3'>
            <Button variant='outline' onClick={() => setDetail(null)}>
              {t('operations.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
