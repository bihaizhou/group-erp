import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck as CertificateIcon, Plus } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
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
import {
  HseErrorNotice,
  HseLoading,
  HseRefresh,
  HseSelect,
  HseStatus,
} from './controls.js';
import { HseAttachments } from './attachments.js';
import { businessDate } from '#lib/business-date';
import {
  certificateStatusKeys,
  certificateTypeKeys,
  type HseCertificate,
  type HseOptions,
  type HsePage,
} from './model.js';

function addYearsYmd(ymd: string, years: number): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const date = new Date(Date.UTC(parts[0] + years, parts[1] - 1, parts[2]));
  return date.toISOString().slice(0, 10);
}

const defaultCertYears = (certType: string) =>
  ['pollution', 'safety', 'special_operation'].includes(certType) ? 3 : 1;

const emptyForm = () => {
  const today = businessDate();
  return {
    subjectId: '',
    holderType: 'company',
    holderId: '',
    holderName: '',
    certType: 'pollution',
    certNo: '',
    issuedAt: today,
    expiresAt: addYearsYmd(today, defaultCertYears('pollution')),
    authority: '',
  };
};

export default function HseCertificatesPage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const pageFields = usePageFieldVisibility('hse-certificates');
  const showField = (field: string) =>
    pageFields.visible('hse.certificate', field);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [transition, setTransition] = useState<{
    row: HseCertificate;
    action: 'renew' | 'revoke' | 'reinstate';
  } | null>(null);
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');
  const [params] = useSearchParams(),
    subjectId = params.get('subjectId') ?? '';
  const options = useQuery({
    retry: false,
    queryKey: ['hse-options'],
    queryFn: ({ signal }) =>
      api.request<{ data: HseOptions }>({ path: 'hse/options', signal }),
  });
  const list = useQuery({
    retry: false,
    queryKey: ['hse-certificates', subjectId, page, statusFilter, typeFilter],
    queryFn: ({ signal }) =>
      api.request<HsePage<HseCertificate>>({
        path: 'hse/certificates',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(typeFilter ? { type: typeFilter } : {}),
          page,
          pageSize: 20,
        },
        signal,
      }),
  });
  const canManage = options.data?.data.permissions.manage ?? false;
  const canApprove = options.data?.data.permissions.approve ?? false;
  const activeCompany = (options.data?.data.subjects ?? []).find(
    (s) => s.id === (form.subjectId || subjectId),
  );
  const employees = useMemo(
    () =>
      (options.data?.data.employees ?? []).filter(
        (employee) => !form.subjectId || employee.subjectId === form.subjectId,
      ),
    [options.data?.data.employees, form.subjectId],
  );
  const create = useMutation({
    retry: false,
    mutationFn: () =>
      api.request({
        path: 'hse/certificates',
        method: 'POST',
        json: {
          subjectId: form.subjectId,
          holderType: form.holderType,
          holderId:
            form.holderType === 'person'
              ? form.holderId || undefined
              : undefined,
          holderName:
            form.holderType === 'person'
              ? (employees.find((employee) => employee.id === form.holderId)
                  ?.name ?? '')
              : form.holderName,
          certType: form.certType,
          certNo: form.certNo,
          issuedAt: form.issuedAt || null,
          expiresAt: form.expiresAt,
          authority: form.authority,
        },
      }),
    onSuccess: () => {
      setOpen(false);
      setForm(emptyForm());
      void queryClient.invalidateQueries({ queryKey: ['hse-certificates'] });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
    },
  });
  const advance = useMutation({
    retry: false,
    mutationFn: () => {
      if (!transition) throw new Error('No transition selected');
      return api.request({
        path: `hse/certificates/${transition.row.id}/transitions`,
        method: 'POST',
        json: {
          version: transition.row.version,
          action: transition.action,
          expiresAt: transition.action === 'renew' ? expiresAt : undefined,
          note: note.trim(),
        },
      });
    },
    onSuccess: () => {
      setTransition(null);
      void queryClient.invalidateQueries({ queryKey: ['hse-certificates'] });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
    },
  });
  const openTransition = (
    row: HseCertificate,
    action: 'renew' | 'revoke' | 'reinstate',
  ) => {
    const nextYear = new Date();
    nextYear.setFullYear(nextYear.getFullYear() + 1);
    setExpiresAt(
      action === 'renew' ? nextYear.toISOString().slice(0, 10) : row.expiresAt,
    );
    setNote('');
    setTransition({ row, action });
  };
  const lastAction = (row: HseCertificate) => {
    const entry = row.history?.at(-1);
    if (!entry) return '—';
    return `${t(`hse.action.${entry.action}`)} · ${new Date(entry.at).toLocaleDateString(i18n.language)}`;
  };
  const knownErrorCodes = [
    'PERMISSION_DENIED',
    'SUBJECT_REQUIRED',
    'OWNER_NOT_FOUND',
    'OWNER_NOT_IN_COMPANY',
    'OWNER_REQUIRED',
    'DUE_REQUIRED',
    'SELF_VERIFICATION',
    'CERTIFICATE_ACTIVE',
    'CERTIFICATE_REVOKED',
    'CERTIFICATE_STATE',
    'EXPIRES_AT_REQUIRED',
    'EXPIRY_NOT_EXTENDED',
    'HOLDER_REQUIRED',
    'HOLDER_NOT_FOUND',
    'HOLDER_NOT_IN_COMPANY',
    'CERTIFICATE_DUPLICATE',
  ];
  const errorText = (error: unknown) => {
    if (error instanceof Error && error.message) {
      return knownErrorCodes.includes(error.message)
        ? t(`hse.error.${error.message}`)
        : error.message;
    }
    return t('hse.saveFailed');
  };
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 20));
  const set = (key: keyof ReturnType<typeof emptyForm>, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const certTypes = useMemo(
    () =>
      certificateTypeKeys.map((key) => ({
        id: key,
        name: t(`hse.certificateType.${key}`),
      })),
    [t],
  );
  return (
    <PageContainer>
      <PageHeader
        title={t('hse.certificates')}
        description={t('hse.certificatesDescription')}
        actions={
          <>
            <HseRefresh
              busy={list.isFetching}
              onClick={() => void list.refetch()}
            />
            {canManage ? (
              <Button
                onClick={() => {
                  const companyName =
                    (options.data?.data.subjects ?? []).find(
                      (s) => s.id === subjectId,
                    )?.name ?? '';
                  setForm({
                    ...emptyForm(),
                    subjectId,
                    holderName: companyName,
                  });
                  setOpen(true);
                }}
              >
                <Plus />
                {t('hse.createCertificate')}
              </Button>
            ) : null}
          </>
        }
      />
      {options.isSuccess && (
        <ReadOnlyNotice canManage={canManage} canApprove={canApprove} />
      )}
      <div className='flex flex-wrap items-end gap-3'>
        <label className='grid w-full gap-1 text-sm sm:w-36'>
          <span>{t('hse.fields.status')}</span>
          <select
            className={nativeSelectClass}
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('hse.allStatus')}</option>
            {certificateStatusKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.status.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <label className='grid w-full gap-1 text-sm sm:w-44'>
          <span>{t('hse.fields.certType')}</span>
          <select
            className={nativeSelectClass}
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('hse.allType')}</option>
            {certificateTypeKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.certificateType.${key}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {list.isError ? (
        <HseErrorNotice error={list.error} retry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <HseLoading />
      ) : rows.length ? (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                {showField('holderName') && (
                  <TableHead>{t('hse.fields.holderName')}</TableHead>
                )}
                {showField('certType') && (
                  <TableHead>{t('hse.fields.certType')}</TableHead>
                )}
                {showField('certNo') && (
                  <TableHead>{t('hse.fields.certNo')}</TableHead>
                )}
                {showField('expiresAt') && (
                  <TableHead>{t('hse.fields.expiresAt')}</TableHead>
                )}
                {showField('authority') && (
                  <TableHead>{t('hse.fields.authority')}</TableHead>
                )}
                {showField('status') && (
                  <TableHead>{t('hse.fields.status')}</TableHead>
                )}
                <TableHead>{t('hse.fields.lastAction')}</TableHead>
                <TableHead className='text-right'>
                  {t('hse.fields.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  {showField('holderName') && (
                    <TableCell>{row.holderName}</TableCell>
                  )}
                  {showField('certType') && (
                    <TableCell>
                      {t(`hse.certificateType.${row.certType}`)}
                    </TableCell>
                  )}
                  {showField('certNo') && <TableCell>{row.certNo}</TableCell>}
                  {showField('expiresAt') && (
                    <TableCell>
                      {new Date(`${row.expiresAt}T00:00:00`).toLocaleDateString(
                        i18n.language,
                      )}
                    </TableCell>
                  )}
                  {showField('authority') && (
                    <TableCell>{row.authority || '—'}</TableCell>
                  )}
                  {showField('status') && (
                    <TableCell>
                      <HseStatus status={row.status} />
                    </TableCell>
                  )}
                  <TableCell className='text-xs text-muted-foreground'>
                    {lastAction(row)}
                  </TableCell>
                  <TableCell className='text-right'>
                    <HseAttachments
                      scope='certificate'
                      scopeId={row.id}
                      canWrite={canManage}
                    />
                    {row.status === 'revoked' ? (
                      canApprove ? (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => openTransition(row, 'reinstate')}
                        >
                          {t('hse.reinstate')}
                        </Button>
                      ) : (
                        '—'
                      )
                    ) : (
                      <span className='inline-flex gap-2'>
                        {canManage ? (
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openTransition(row, 'renew')}
                          >
                            {t('hse.renew')}
                          </Button>
                        ) : null}
                        {canApprove ? (
                          <Button
                            size='sm'
                            variant='outline'
                            className='text-destructive hover:text-destructive'
                            onClick={() => openTransition(row, 'revoke')}
                          >
                            {t('hse.revoke')}
                          </Button>
                        ) : null}
                        {!canManage && !canApprove ? '—' : null}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className='flex items-center justify-end gap-2 text-sm'>
            <span className='text-muted-foreground'>
              {t('hse.pageOf', { page, pages, total })}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              {t('hse.previous')}
            </Button>
            <Button
              variant='outline'
              size='sm'
              disabled={page >= pages}
              onClick={() => setPage((value) => Math.min(pages, value + 1))}
            >
              {t('hse.next')}
            </Button>
          </div>
        </>
      ) : (
        <div className='flex flex-col items-center gap-3 rounded-xl border border-dashed py-12'>
          <CertificateIcon className='size-5 text-muted-foreground' />
          <p className='text-sm text-muted-foreground'>
            {t('hse.emptyCertificates')}
          </p>
          {statusFilter || typeFilter ? (
            <Button
              variant='outline'
              size='sm'
              onClick={() => {
                setStatusFilter('');
                setTypeFilter('');
                setPage(1);
              }}
            >
              {t('hse.clearFilters')}
            </Button>
          ) : null}
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>{t('hse.createCertificate')}</DialogTitle>
            <DialogDescription className='space-y-1.5'>
              <span className='block'>
                {t('hse.createCertificateDescription')}
              </span>
              {activeCompany ? (
                <StatusBadge tone='info' size='sm'>
                  {activeCompany.name}
                </StatusBadge>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4'>
            <div className='grid gap-2 sm:grid-cols-2'>
              {showField('holderType') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.holderType')}</span>
                  <HseSelect
                    value={form.holderType}
                    onChange={(value) =>
                      setForm((current) => ({
                        ...current,
                        holderType: value,
                        holderName:
                          value === 'company' && !current.holderName.trim()
                            ? (activeCompany?.name ?? '')
                            : current.holderName,
                      }))
                    }
                    options={[
                      { id: 'company', name: t('hse.holderType.company') },
                      { id: 'person', name: t('hse.holderType.person') },
                    ]}
                  />
                </label>
              )}
              {form.holderType === 'person' ? (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.holder')}</span>
                  <HseSelect
                    value={form.holderId}
                    onChange={(value) => set('holderId', value)}
                    options={employees}
                    placeholder={t('hse.selectHolder')}
                  />
                </label>
              ) : (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.holderName')}</span>
                  <Input
                    value={form.holderName}
                    onChange={(event) => set('holderName', event.target.value)}
                  />
                </label>
              )}
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.certType')}</span>
                <HseSelect
                  value={form.certType}
                  onChange={(value) => set('certType', value)}
                  options={certTypes}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.certNo')}</span>
                <Input
                  value={form.certNo}
                  onChange={(event) => set('certNo', event.target.value)}
                />
              </label>
              {showField('authority') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.authority')}</span>
                  <Input
                    value={form.authority}
                    onChange={(event) => set('authority', event.target.value)}
                  />
                </label>
              )}
              {showField('issuedAt') && (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.issuedAt')}</span>
                  <Input
                    type='date'
                    value={form.issuedAt}
                    onChange={(event) => set('issuedAt', event.target.value)}
                  />
                </label>
              )}
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.expiresAt')}</span>
                <Input
                  type='date'
                  value={form.expiresAt}
                  onChange={(event) => set('expiresAt', event.target.value)}
                />
              </label>
            </div>
            {create.isError ? (
              <p className='text-sm text-destructive'>
                {errorText(create.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setOpen(false)}
              disabled={create.isPending}
            >
              {t('hse.cancel')}
            </Button>
            <Button
              onClick={() => create.mutate()}
              disabled={
                create.isPending ||
                !form.subjectId ||
                (form.holderType === 'person'
                  ? !form.holderId
                  : !form.holderName.trim()) ||
                !form.certNo.trim() ||
                !form.expiresAt
              }
            >
              {create.isPending ? t('hse.saving') : t('hse.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={transition !== null}
        onOpenChange={(value) => {
          if (!value) setTransition(null);
        }}
      >
        <DialogContent className='sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>
              {transition
                ? t(`hse.action.${transition.action}`)
                : t('hse.fields.actions')}
            </DialogTitle>
            <DialogDescription>
              {t('hse.certificateTransitionDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            {transition?.action === 'renew' ? (
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.newExpiresAt')}</span>
                <Input
                  type='date'
                  value={expiresAt}
                  onChange={(event) => setExpiresAt(event.target.value)}
                />
              </label>
            ) : null}
            <label className='grid gap-1.5 text-sm'>
              <span>{t('hse.fields.note')}</span>
              <Textarea
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            {advance.isError ? (
              <p className='text-sm text-destructive'>
                {errorText(advance.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setTransition(null)}
              disabled={advance.isPending}
            >
              {t('hse.cancel')}
            </Button>
            <Button
              onClick={() => advance.mutate()}
              disabled={
                advance.isPending ||
                !note.trim() ||
                (transition?.action === 'renew' && !expiresAt)
              }
            >
              {advance.isPending ? t('hse.saving') : t('hse.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
