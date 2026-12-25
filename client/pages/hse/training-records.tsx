import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GraduationCap, Plus, Search } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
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
import { nativeSelectClass } from '#components/native-controls';
import { businessDate } from '#lib/business-date';
import {
  trainingCourseTypeKeys,
  trainingStatusKeys,
  type HseCertificate,
  type HseOptions,
  type HsePage,
  type HseTrainingRecord,
} from './model.js';

const emptyForm = () => ({
  subjectId: '',
  personId: '',
  courseType: 'safety',
  courseName: '',
  completedAt: businessDate(),
  score: '',
  certificateId: '',
});

export default function HseTrainingRecordsPage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const toast = useToaster();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<HseTrainingRecord | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>([]);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [validationError, setValidationError] = useState('');
  const [params] = useSearchParams(),
    subjectId = params.get('subjectId') ?? '';
  const pageFields = usePageFieldVisibility('hse-training-records');
  const showField = (field: string) =>
    pageFields.visible('hse.trainingRecord', field);
  const options = useQuery({
    retry: false,
    queryKey: ['hse-options'],
    queryFn: ({ signal }) =>
      api.request<{ data: HseOptions }>({ path: 'hse/options', signal }),
  });
  const list = useQuery({
    retry: false,
    queryKey: [
      'hse-training-records',
      subjectId,
      page,
      statusFilter,
      typeFilter,
    ],
    queryFn: ({ signal }) =>
      api.request<HsePage<HseTrainingRecord>>({
        path: 'hse/training-records',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(typeFilter ? { courseType: typeFilter } : {}),
          page,
          pageSize: 20,
        },
        signal,
      }),
  });
  const canManage = options.data?.data.permissions.manage ?? false;
  const canApprove = options.data?.data.permissions.approve ?? false;
  const activeCompany = (options.data?.data.subjects ?? []).find(
    (s) => s.id === (editing?.subjectId || form.subjectId || subjectId),
  );
  const certificatesQuery = useQuery({
    retry: false,
    enabled: open,
    queryKey: ['hse-certificates-picker', form.subjectId || subjectId],
    queryFn: ({ signal }) =>
      api.request<HsePage<HseCertificate>>({
        path: 'hse/certificates',
        query: {
          ...(form.subjectId || subjectId
            ? { subjectId: form.subjectId || subjectId }
            : {}),
          page: 1,
          pageSize: 100,
        },
        signal,
      }),
  });
  const singlePersonId = editing
    ? form.personId
    : selectedPersonIds.length === 1
      ? selectedPersonIds[0]
      : '';
  const selectedEmployeeRaw = (options.data?.data.employees ?? []).find(
    (employee) => employee.id === singlePersonId,
  );
  const certificateOptions = useMemo(() => {
    const all = certificatesQuery.data?.data ?? [];
    if (!singlePersonId) return all;
    return all.filter(
      (cert) =>
        cert.holderId === singlePersonId ||
        (cert.holderType === 'person' &&
          selectedEmployeeRaw &&
          cert.holderName === selectedEmployeeRaw.name),
    );
  }, [certificatesQuery.data?.data, singlePersonId, selectedEmployeeRaw]);
  const companyUnits = useMemo(
    () =>
      (options.data?.data.units ?? []).filter(
        (unit) => !form.subjectId || unit.subjectId === form.subjectId,
      ),
    [options.data?.data.units, form.subjectId],
  );
  const unitNameById = useMemo(
    () => new Map(companyUnits.map((unit) => [unit.id, unit.name] as const)),
    [companyUnits],
  );
  const companyEmployees = useMemo(
    () =>
      (options.data?.data.employees ?? []).filter(
        (employee) => !form.subjectId || employee.subjectId === form.subjectId,
      ),
    [options.data?.data.employees, form.subjectId],
  );
  const filteredEmployees = useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return companyEmployees;
    return companyEmployees.filter(
      (employee) =>
        employee.name.toLowerCase().includes(q) ||
        employee.code.toLowerCase().includes(q),
    );
  }, [companyEmployees, employeeSearch]);
  const selectedSet = useMemo(
    () => new Set(selectedPersonIds),
    [selectedPersonIds],
  );
  const save = useMutation({
    retry: false,
    mutationFn: () => {
      const json = {
        courseType: form.courseType,
        courseName: form.courseName.trim(),
        completedAt: form.completedAt,
        score: form.score === '' ? null : Number(form.score),
        certificateId:
          editing || selectedPersonIds.length <= 1
            ? form.certificateId.trim() || null
            : null,
      };
      if (editing) {
        return api.request({
          path: `hse/training-records/${editing.id}`,
          method: 'PATCH',
          json: { ...json, version: editing.version },
        });
      }
      return api.request({
        path: 'hse/training-records',
        method: 'POST',
        json:
          selectedPersonIds.length > 1
            ? {
                ...json,
                subjectId: form.subjectId,
                personIds: selectedPersonIds,
              }
            : {
                ...json,
                subjectId: form.subjectId,
                personId: selectedPersonIds[0],
              },
      });
    },
    onSuccess: () => {
      const count = editing ? 1 : selectedPersonIds.length;
      setOpen(false);
      setEditing(null);
      setForm(emptyForm());
      setSelectedPersonIds([]);
      setEmployeeSearch('');
      setValidationError('');
      toast.show({
        type: 'success',
        title:
          !editing && count > 1
            ? t('hse.batchTrainingCreated', { count })
            : t('hse.save'),
      });
      void queryClient.invalidateQueries({
        queryKey: ['hse-training-records'],
      });
      void queryClient.invalidateQueries({ queryKey: ['hse-overview'] });
    },
    onError: (err) => {
      toast.show({
        type: 'error',
        title: errorText(err),
      });
    },
  });
  const openCreate = () => {
    setEditing(null);
    setValidationError('');
    setEmployeeSearch('');
    const subjects = options.data?.data.subjects ?? [];
    const curEmpId = options.data?.data.currentEmployeeId ?? '';
    const curEmp = (options.data?.data.employees ?? []).find(
      (emp) => emp.id === curEmpId,
    );
    const defaultSubjectId =
      subjectId ||
      curEmp?.subjectId ||
      (subjects.length === 1 ? subjects[0].id : '');
    const initialPerson =
      curEmp && (!defaultSubjectId || curEmp.subjectId === defaultSubjectId)
        ? curEmp.id
        : '';
    setForm({
      ...emptyForm(),
      subjectId: defaultSubjectId,
      personId: initialPerson,
    });
    setSelectedPersonIds(initialPerson ? [initialPerson] : []);
    setOpen(true);
  };
  const openEdit = (row: HseTrainingRecord) => {
    setEditing(row);
    setValidationError('');
    setEmployeeSearch('');
    setSelectedPersonIds([row.personId]);
    setForm({
      subjectId: row.subjectId,
      personId: row.personId,
      courseType: row.courseType,
      courseName: row.courseName,
      completedAt: row.completedAt,
      score: row.score === null ? '' : String(row.score),
      certificateId: row.certificateId ?? '',
    });
    setOpen(true);
  };
  const toggleEmployee = (employeeId: string, checked: boolean) => {
    setValidationError('');
    setSelectedPersonIds((current) => {
      const next = checked
        ? current.includes(employeeId)
          ? current
          : [...current, employeeId]
        : current.filter((id) => id !== employeeId);
      if (next.length === 1) {
        const pickedEmp = companyEmployees.find((emp) => emp.id === next[0]);
        const matchingCerts = (certificatesQuery.data?.data ?? []).filter(
          (cert) =>
            cert.holderId === next[0] ||
            (cert.holderType === 'person' &&
              pickedEmp &&
              cert.holderName === pickedEmp.name),
        );
        if (matchingCerts.length === 1) {
          setForm((prev) => ({
            ...prev,
            personId: next[0],
            certificateId: prev.certificateId || matchingCerts[0].id,
          }));
        }
      }
      return next;
    });
  };
  const handleSave = () => {
    if (!editing && !form.subjectId) {
      setValidationError(t('hse.error.SUBJECT_REQUIRED'));
      return;
    }
    if (!editing && selectedPersonIds.length === 0) {
      setValidationError(t('hse.error.PERSON_REQUIRED'));
      return;
    }
    if (!form.courseName.trim() || !form.completedAt) {
      setValidationError(t('hse.requiredFieldsMissing'));
      return;
    }
    setValidationError('');
    save.mutate();
  };
  const knownErrorCodes = [
    'PERMISSION_DENIED',
    'SUBJECT_REQUIRED',
    'PERSON_REQUIRED',
    'PERSON_NOT_FOUND',
    'PERSON_NOT_IN_COMPANY',
    'HSE_CONFLICT',
    'HSE_FORBIDDEN',
    'HSE_NOT_FOUND',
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
  return (
    <PageContainer>
      <PageHeader
        title={t('hse.trainingRecords')}
        description={t('hse.trainingRecordsDescription')}
        actions={
          <>
            <HseRefresh
              busy={list.isFetching}
              onClick={() => void list.refetch()}
            />
            {canManage ? (
              <Button onClick={openCreate}>
                <Plus />
                {t('hse.createTrainingRecord')}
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
            {trainingStatusKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.status.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <label className='grid w-full gap-1 text-sm sm:w-40'>
          <span>{t('hse.fields.courseType')}</span>
          <select
            className={nativeSelectClass}
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value=''>{t('hse.allType')}</option>
            {trainingCourseTypeKeys.map((key) => (
              <option key={key} value={key}>
                {t(`hse.trainingCourseType.${key}`)}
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
                {showField('personId') ? (
                  <TableHead>{t('hse.fields.person')}</TableHead>
                ) : null}
                {showField('courseName') ? (
                  <TableHead>{t('hse.fields.courseName')}</TableHead>
                ) : null}
                {showField('courseType') ? (
                  <TableHead>{t('hse.fields.courseType')}</TableHead>
                ) : null}
                {showField('completedAt') ? (
                  <TableHead>{t('hse.fields.completedAt')}</TableHead>
                ) : null}
                {showField('score') ? (
                  <TableHead>{t('hse.fields.score')}</TableHead>
                ) : null}
                {showField('certificateId') ? (
                  <TableHead>{t('hse.fields.certificateId')}</TableHead>
                ) : null}
                {showField('status') ? (
                  <TableHead>{t('hse.fields.status')}</TableHead>
                ) : null}
                <TableHead className='text-right'>
                  {t('hse.fields.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  {showField('personId') ? (
                    <TableCell>{row.personName || '—'}</TableCell>
                  ) : null}
                  {showField('courseName') ? (
                    <TableCell className='max-w-56 truncate'>
                      {row.courseName}
                    </TableCell>
                  ) : null}
                  {showField('courseType') ? (
                    <TableCell>
                      {t(`hse.trainingCourseType.${row.courseType}`)}
                    </TableCell>
                  ) : null}
                  {showField('completedAt') ? (
                    <TableCell>{row.completedAt}</TableCell>
                  ) : null}
                  {showField('score') ? (
                    <TableCell>{row.score ?? '—'}</TableCell>
                  ) : null}
                  {showField('certificateId') ? (
                    <TableCell className='max-w-40 truncate text-xs text-muted-foreground'>
                      {row.certificateId || '—'}
                    </TableCell>
                  ) : null}
                  {showField('status') ? (
                    <TableCell>
                      <HseStatus status={row.status} />
                    </TableCell>
                  ) : null}
                  <TableCell className='text-right'>
                    {canManage ? (
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => openEdit(row)}
                      >
                        {t('hse.edit')}
                      </Button>
                    ) : (
                      '—'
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
          <GraduationCap className='size-5 text-muted-foreground' />
          <p className='text-sm text-muted-foreground'>
            {t('hse.emptyTrainingRecords')}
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
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle>
              {editing ? t('hse.edit') : t('hse.createTrainingRecord')}
            </DialogTitle>
            <DialogDescription className='space-y-1.5'>
              <span className='block'>
                {t('hse.createTrainingRecordDescription')}
              </span>
              {!editing && activeCompany ? (
                <StatusBadge tone='info' size='sm'>
                  {activeCompany.name}
                </StatusBadge>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-4'>
            {!editing &&
            !subjectId &&
            (options.data?.data.subjects.length ?? 0) > 1 ? (
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.subject')} *</span>
                <HseSelect
                  value={form.subjectId}
                  onChange={(value) => {
                    setValidationError('');
                    setForm((current) => ({
                      ...current,
                      subjectId: value,
                      personId: '',
                      certificateId: '',
                    }));
                    setSelectedPersonIds([]);
                  }}
                  options={options.data?.data.subjects ?? []}
                  placeholder={t('hse.selectCompany')}
                />
              </label>
            ) : null}

            {editing ? (
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.person')} *</span>
                <Input
                  value={
                    editing.personName ||
                    selectedEmployeeRaw?.name ||
                    editing.personId
                  }
                  disabled
                />
              </label>
            ) : (
              <div className='grid gap-2 text-sm'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <span className='font-medium'>
                    {t('hse.fields.person')} *
                  </span>
                  <Badge variant='secondary'>
                    {t('hse.selectedCount', {
                      count: selectedPersonIds.length,
                    })}
                  </Badge>
                </div>
                <div className='flex flex-wrap items-center gap-2'>
                  <div className='relative min-w-44 flex-1'>
                    <Search className='pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground' />
                    <Input
                      className='pl-8'
                      value={employeeSearch}
                      onChange={(event) =>
                        setEmployeeSearch(event.target.value)
                      }
                      placeholder={t('hse.searchEmployees')}
                      aria-label={t('hse.searchEmployees')}
                    />
                  </div>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={!companyEmployees.length}
                    onClick={() => {
                      setValidationError('');
                      setSelectedPersonIds(companyEmployees.map((e) => e.id));
                    }}
                  >
                    {t('hse.selectAllCompany')}
                  </Button>
                  {companyUnits.length > 0 ? (
                    <select
                      aria-label={t('hse.selectByUnit')}
                      className={nativeSelectClass + ' w-auto max-w-44'}
                      value=''
                      onChange={(event) => {
                        const chosenUnitId = event.target.value;
                        if (!chosenUnitId) return;
                        setValidationError('');
                        const unitEmpIds = companyEmployees
                          .filter((emp) => emp.unitId === chosenUnitId)
                          .map((emp) => emp.id);
                        setSelectedPersonIds((current) => [
                          ...new Set([...current, ...unitEmpIds]),
                        ]);
                      }}
                    >
                      <option value=''>{t('hse.selectByUnit')}</option>
                      {companyUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {selectedPersonIds.length > 0 ? (
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      onClick={() => setSelectedPersonIds([])}
                    >
                      {t('hse.clearSelection')}
                    </Button>
                  ) : null}
                </div>
                <div className='max-h-48 divide-y overflow-y-auto rounded-md border'>
                  {filteredEmployees.length === 0 ? (
                    <p className='px-3 py-6 text-center text-xs text-muted-foreground'>
                      {t('hse.noMatchingEmployees')}
                    </p>
                  ) : (
                    filteredEmployees.map((employee) => {
                      const checked = selectedSet.has(employee.id);
                      const unitName = employee.unitId
                        ? unitNameById.get(employee.unitId)
                        : '';
                      return (
                        <label
                          key={employee.id}
                          className='flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/40'
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(next) =>
                              toggleEmployee(employee.id, next === true)
                            }
                          />
                          <span className='font-medium'>{employee.name}</span>
                          <span className='font-mono text-xs text-muted-foreground'>
                            {employee.code}
                          </span>
                          {unitName ? (
                            <span className='ml-auto truncate text-xs text-muted-foreground'>
                              {unitName}
                            </span>
                          ) : null}
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <div className='grid gap-2 sm:grid-cols-2'>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.courseType')} *</span>
                <HseSelect
                  value={form.courseType}
                  onChange={(value) => {
                    setValidationError('');
                    set('courseType', value);
                  }}
                  options={trainingCourseTypeKeys.map((key) => ({
                    id: key,
                    name: t(`hse.trainingCourseType.${key}`),
                  }))}
                />
              </label>
              <label className='grid gap-1.5 text-sm'>
                <span>{t('hse.fields.completedAt')} *</span>
                <Input
                  type='date'
                  value={form.completedAt}
                  onChange={(event) => {
                    setValidationError('');
                    set('completedAt', event.target.value);
                  }}
                />
              </label>
              {showField('score') ? (
                <label className='grid gap-1.5 text-sm'>
                  <span>{t('hse.fields.score')}</span>
                  <Input
                    type='number'
                    min={0}
                    max={1000}
                    value={form.score}
                    onChange={(event) => set('score', event.target.value)}
                  />
                </label>
              ) : null}
              {showField('certificateId') ? (
                editing || selectedPersonIds.length <= 1 ? (
                  <label className='grid gap-1.5 text-sm'>
                    <span>{t('hse.fields.certificateId')}</span>
                    <select
                      className={nativeSelectClass}
                      value={form.certificateId}
                      onChange={(event) =>
                        set('certificateId', event.target.value)
                      }
                    >
                      <option value=''>{t('hse.selectCertificate')}</option>
                      {form.certificateId &&
                      !certificateOptions.some(
                        (cert) => cert.id === form.certificateId,
                      ) ? (
                        <option value={form.certificateId}>
                          {form.certificateId}
                        </option>
                      ) : null}
                      {certificateOptions.map((cert) => (
                        <option key={cert.id} value={cert.id}>
                          {`${cert.certNo} · ${t(`hse.certificateType.${cert.certType}`)} · ${cert.holderName}`}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <div className='flex items-end text-xs text-muted-foreground'>
                    {t('hse.batchCertificateHint')}
                  </div>
                )
              ) : null}
            </div>
            <label className='grid gap-1.5 text-sm'>
              <span>{t('hse.fields.courseName')} *</span>
              <Input
                value={form.courseName}
                onChange={(event) => {
                  setValidationError('');
                  set('courseName', event.target.value);
                }}
              />
            </label>
            {validationError ? (
              <p role='alert' className='text-sm text-destructive'>
                {validationError}
              </p>
            ) : null}
            {save.isError ? (
              <p role='alert' className='text-sm text-destructive'>
                {errorText(save.error)}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setOpen(false)}
              disabled={save.isPending}
            >
              {t('hse.cancel')}
            </Button>
            <Button onClick={handleSave} disabled={save.isPending}>
              {save.isPending ? t('hse.saving') : t('hse.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
