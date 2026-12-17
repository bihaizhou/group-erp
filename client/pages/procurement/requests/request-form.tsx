import { useDemandAttachmentMetadata } from '#components/demand-attachments/hooks';
import { AccessDenied } from '#components/access-denied';
import type { DemandAttachment } from '#components/demand-attachments/model';
import { DemandAttachments } from '#components/demand-attachments/index';
import { useRef, useState, type FormEvent } from 'react';
import {
  useLocation,
  useNavigate,
  useParams,
  useResolvedPath,
  Outlet,
} from 'react-router';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { Plus } from 'lucide-react';
import { BackButton } from '#components/back-button';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { RouteChildPage } from '#components/route-child-page';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { DatePicker } from '#components/date-picker';
import { Button } from '#components/ui/button';
import { Textarea } from '#components/ui/textarea';
import { Input } from '#components/ui/input';
import {
  Field,
  FieldLabel,
  FieldError,
  FieldDescription,
} from '#components/ui/field';
import { Card, CardHeader, CardTitle, CardContent } from '#components/ui/card';
import { CompanyIdentity } from '#components/company-scope';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Spinner } from '#components/ui/spinner';
import { randomUuid } from '#lib/random-id';
import { revealFormError } from '#lib/form-feedback';
import { useCurrentCompany } from '../../../company/use-company-scope.js';
import {
  ui,
  useRequest,
  useCapabilities,
  usePurchaseCan,
  usePurchaseIdentity,
  usePurchaseRefresh,
  useRequestKey,
  useLeaveGuard,
  useConfirm,
} from './hooks.js';
import { ErrorNotice, Loading, ConflictChoices } from './controls.js';
import {
  blankContent,
  requestContent,
  validateContent,
  same,
  newLine,
  compareContent,
  applyContentMerge,
  type Content,
  type PurchaseRequest,
  type PurchaseIdentity,
  type Choice,
  type DemandLine,
  type Preview,
} from './model.js';
import { LineEditor } from './line-editor.js';
type Mode = 'new' | 'edit' | 'copy';
export interface FormContext {
  content: Content;
  setSelection: (
    lineId: string,
    selection: DemandLine['selection'],
    preview: Preview,
  ) => void;
  hints: Record<string, Preview>;
  allowNavigation: (fn: () => void) => void;
}
export default function RequestFormPage() {
  const { t } = useTranslation(),
    { requestId } = useParams(),
    path = useResolvedPath('.').pathname;
  const mode: Mode = path.endsWith('/new')
    ? 'new'
    : path.endsWith('/copy')
      ? 'copy'
      : 'edit';
  const pageKey =
    mode === 'new' || mode === 'copy'
      ? 'procurement-requests-new'
      : path.endsWith('/edit')
        ? 'procurement-requests-edit'
        : 'procurement-requests-list-edit';
  const pageFields = usePageFieldVisibility(pageKey);
  const showPageField = (field: string) =>
    pageFields.visible('purchase.request', field);
  const record = useRequest(mode === 'new' ? undefined : requestId, pageKey),
    cap = useCapabilities(mode === 'new' ? undefined : requestId),
    create = usePurchaseCan('create'),
    purchaseIdentity = usePurchaseIdentity(mode === 'new');
  const [loaded, setLoaded] = useState<{
    identity: string;
    record: PurchaseRequest;
    canOpen: boolean;
  }>();
  const identity = `${mode}-${requestId}`;
  if (loaded && loaded.identity !== identity) setLoaded(undefined);
  if (
    mode !== 'new' &&
    loaded?.identity !== identity &&
    record.data &&
    cap.data &&
    !record.isFetching &&
    !cap.isFetching
  )
    setLoaded({
      identity,
      record: record.data.data,
      canOpen: !!cap.data.data.actions[mode === 'copy' ? 'copy' : 'update']?.enabled,
    });
  const ready = loaded?.identity === identity ? loaded.record : undefined;
  const allowed =
    mode === 'new'
      ? create.can
      : cap.data?.data.actions[mode === 'copy' ? 'copy' : 'update']?.visible;
  const title = t(
    ui(
      mode === 'new'
        ? 'createTitle'
        : mode === 'copy'
          ? 'copyTitle'
          : 'editTitle',
    ),
  );
  const hasPosition =
    !!purchaseIdentity.data?.data.employee &&
    purchaseIdentity.data.data.companies.some(
      (company) => company.units.length > 0,
    );
  return (
    <RouteChildPage>
      <PageContainer>
        {mode === 'new' ? (
          create.isPending || purchaseIdentity.isPending ? (
            <Loading kind='form' />
          ) : !allowed ? (
            <>
              <BackButton />
              <AccessDenied title={t(ui('forbidden'))} />
            </>
          ) : purchaseIdentity.error ? (
            <>
              <BackButton />
              <ErrorNotice
                error={purchaseIdentity.error}
                retry={() => void purchaseIdentity.refetch()}
              />
            </>
          ) : !purchaseIdentity.data?.data.employee ||
            !purchaseIdentity.data.data.companies.length ? (
            <>
              <BackButton />
              <PageHeader title={title} />
              <Alert variant='destructive'>
                <AlertDescription>{t(ui('noEmploymentHint'))}</AlertDescription>
              </Alert>
            </>
          ) : !hasPosition ? (
            <>
              <BackButton />
              <PageHeader title={title} />
              <Alert variant='destructive'>
                <AlertDescription>
                  {t(ui('noProcurementPositionHint'))}
                </AlertDescription>
              </Alert>
            </>
          ) : (
            <FormBody
              mode={mode}
              path={path}
              identity={purchaseIdentity.data.data}
              showPageField={showPageField}
            />
          )
        ) : ready && !loaded?.canOpen ? (
          <>
            <BackButton />
            <Alert>
              <AlertDescription>
                {t(ui(allowed ? 'notDraft' : 'forbidden'))}
              </AlertDescription>
            </Alert>
          </>
        ) : ready ? (
          <FormBody
            key={identity}
            mode={mode}
            path={path}
            initial={ready}
            showPageField={showPageField}
          />
        ) : record.error || cap.error ? (
          <>
            <BackButton />
            <ErrorNotice
              error={record.error ?? cap.error}
              retry={() => {
                void record.refetch();
                void cap.refetch();
              }}
            />
          </>
        ) : (
          <>
            <PageHeader title={title} />
            <Loading kind='form' />
          </>
        )}
      </PageContainer>
    </RouteChildPage>
  );
}
function FormBody({
  mode,
  path,
  initial,
  identity,
  showPageField,
}: {
  mode: Mode;
  path: string;
  initial?: PurchaseRequest;
  identity?: PurchaseIdentity;
  showPageField: (field: string) => boolean;
}) {
  const { t } = useTranslation(),
    api = useApiClient(),
    toaster = useToaster(),
    navigate = useNavigate(),
    location = useLocation(),
    scope = useCurrentCompany(),
    refresh = usePurchaseRefresh();
  const pageKey =
    mode === 'new' || mode === 'copy'
      ? 'procurement-requests-new'
      : path.endsWith('/edit')
        ? 'procurement-requests-edit'
        : 'procurement-requests-list-edit';
  const initialContent = () => {
    const requestedCompanyId =
      mode === 'new'
        ? (scope?.id ?? identity?.default?.subjectId ?? '')
        : (initial?.subjectId ?? scope?.id ?? '');
    const matchedCompany =
      mode === 'new' && identity?.companies.length
        ? (identity.companies.find((item) => item.id === requestedCompanyId) ??
          identity.companies.find(
            (item) => item.id === identity.default?.subjectId,
          ) ??
          identity.companies[0])
        : undefined;
    const selectedCompanyId = matchedCompany?.id ?? requestedCompanyId;
    const c = initial
      ? requestContent(initial)
      : blankContent(selectedCompanyId);
    if (mode === 'new' && identity?.employee && matchedCompany) {
      c.subjectId = matchedCompany.id;
      c.requesterEmployeeId = identity.employee.id;
      c.requestingUnitId =
        matchedCompany.units.find((item) => item.primary)?.id ??
        matchedCompany.units[0]?.id ??
        null;
    }
    if (mode === 'copy') {
      c.lines = c.lines.map((l) => ({ ...l, id: randomUuid() }));
      c.attachments = [];
    }
    return c;
  };
  const redirectedFromScope =
    mode === 'new' &&
    Boolean(scope?.id) &&
    Boolean(identity?.companies.length) &&
    !identity?.companies.some((item) => item.id === scope?.id);
  const [baseline, setBaseline] = useState(initialContent),
    [draft, setDraft] = useState(() => structuredClone(baseline)),
    [row, setRow] = useState(initial),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState<unknown>(),
    [serverErrors, setServerErrors] = useState<Record<string, string>>({}),
    [attempted, setAttempted] = useState(false),
    [attemptedSubmit, setAttemptedSubmit] = useState(false),
    [latest, setLatest] = useState<PurchaseRequest>(),
    [choices, setChoices] = useState<Record<string, 'local' | 'server'>>({}),
    [refs] = useState<Record<string, Choice | undefined>>(() => {
      const result: Record<string, Choice | undefined> = {};
      if (!identity) return result;
      if (identity.employee) result.requester = identity.employee;
      const company = identity.companies.find(
          (item) => item.id === baseline.subjectId,
        ),
        unit = company?.units.find(
          (item) => item.id === baseline.requestingUnitId,
        );
      if (company) result.company = company;
      if (unit) result.unit = unit;
      return result;
    }),
    [hints, setHints] = useState<Record<string, Preview>>(() =>
      Object.fromEntries(
        (initial?.lines ?? [])
          .filter((l) => l.status === 'active')
          .map((line, i) => [
            mode === 'copy' ? (baseline.lines[i]?.id ?? line.id) : line.id,
            line,
          ]),
      ),
    );
  const key = useRequestKey(),
    busyRef = useRef(false),
    confirm = useConfirm();
  const dirty = !same(baseline, draft) || !!reason.trim(),
    guard = useLeaveGuard(dirty, busy || uploading, path);
  const cap = useCapabilities(mode === 'new' ? undefined : initial?.id),
    create = usePurchaseCan('create');
  const currentCapability =
    cap.data?.data.actions[mode === 'copy' ? 'copy' : 'update'];
  const allowed =
    mode === 'new' ? create.can : !cap.error && !!currentCapability?.enabled;
  const terminal =
    error instanceof ApiClientError && [401, 403, 404].includes(error.status);
  const remoteNotDraft = mode === 'edit' && latest && latest.status !== 'draft';
  const errors: Record<string, string> = {
    ...serverErrors,
    ...(attempted
      ? validateContent(
          draft,
          mode === 'new' ? undefined : reason,
          attemptedSubmit,
        )
      : {}),
  };
  const fieldError = (name: string) => {
    const label =
      name === 'subjectId'
        ? 'company'
        : name === 'requestingUnitId'
          ? 'unit'
          : name === 'requesterEmployeeId'
            ? 'requester'
            : name;
    const code = errors[name];
    const message =
      code === 'neededOnBeforeBusinessDate'
        ? '需求日期不能早于业务日期'
        : code === 'linesRequired'
          ? '请至少添加一条采购需求明细后再提交审核'
          : code
            ? t(ui(code), { field: t(ui(label)) })
            : '';
    return <>{code && <FieldError>{message}</FieldError>}</>;
  };
  const update = <K extends keyof Content>(field: K, value: Content[K]) => {
    setServerErrors((old) =>
      Object.fromEntries(Object.entries(old).filter(([key]) => key !== field)),
    );
    setDraft((old) => ({ ...old, [field]: value }));
  };
  const title = t(
    ui(
      mode === 'new'
        ? 'createTitle'
        : mode === 'copy'
          ? 'copyTitle'
          : 'editTitle',
    ),
  );
  const exit = () =>
    void navigate(
      { pathname: '..', search: location.search },
      { replace: true, relative: 'route' },
    );
  const cancel = async () => {
    if (await guard.leave()) exit();
  };
  const submit = async (event: FormEvent, alsoSubmit = false) => {
    event.preventDefault();
    if (busyRef.current || uploading || !allowed || terminal || remoteNotDraft)
      return;
    setAttempted(true);
    setAttemptedSubmit(alsoSubmit);
    const invalid = validateContent(
      draft,
      mode === 'new' ? undefined : reason,
      alsoSubmit,
    );
    if (Object.keys(invalid).length) {
      const keys = Object.keys(invalid);
      const firstCode = invalid[keys[0]];
      const msg =
        firstCode === 'neededOnBeforeBusinessDate'
          ? '需求日期不能早于业务日期'
          : firstCode === 'linesRequired'
            ? '请至少添加一条采购需求明细后再提交审核'
            : alsoSubmit
              ? `提交审核前请先完善 ${keys.length} 项必填或有误字段`
              : `请先完善表单中的 ${keys.length} 项必填或有误字段`;
      revealFormError({
        container: document.getElementById('purchase-request-form'),
        targetIds: keys.map((k) => (k.startsWith('line-') ? k : `purchase-${k}`)),
        message: msg,
        count: keys.length,
      });
      return;
    }
    const body = {
      // `supplierName` is a display-only companion of `supplierId`; the API
      // validates line inputs strictly and resolves the name itself.
      content: {
        ...draft,
        period:
          draft.period?.trim() ||
          (draft.businessDate ? draft.businessDate.slice(0, 7) : null),
        lines: draft.lines.map((line) => ({
          id: line.id,
          selection: line.selection,
          supplierId: line.supplierId,
          originalName: line.originalName,
          originalSpecification: line.originalSpecification,
          usage: line.usage,
          notes: line.notes,
        })),
      },
      ...(mode !== 'new'
        ? {
            version: row!.revision,
            lifecycleVersion: row!.lifecycleVersion,
            reason: reason.trim(),
          }
        : {}),
    };
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.request<{ data: PurchaseRequest }>({
        path:
          mode === 'new'
            ? 'procurement/requests'
            : mode === 'copy'
              ? `procurement/requests/${row!.id}/copy`
              : `procurement/requests/${row!.id}`,
        method: mode === 'edit' ? 'PATCH' : 'POST',
        json: { ...body, requestKey: key.for(body) },
        headers: { 'x-page-key': pageKey },
      });
      guard.complete();
      if (alsoSubmit) {
        try {
          const submitted = await api.request<{ data: PurchaseRequest }>({
            path: `procurement/requests/${result.data.id}/submit`,
            method: 'POST',
            json: {
              version: result.data.revision,
              lifecycleVersion: result.data.lifecycleVersion,
              reason: draft.usage.trim() || t(ui('submit')),
              requestKey: key.for({
                submitId: result.data.id,
                version: result.data.revision,
              }),
            },
            headers: { 'x-page-key': pageKey },
          });
          void refresh();
          toaster.show({
            type: 'success',
            title: t(ui('submitted'), {
              code: submitted.data.code,
              defaultValue: `${submitted.data.code} 已保存并提交审核`,
            }),
          });
          exit();
          return;
        } catch (submitError) {
          void refresh();
          toaster.show({
            type: 'warning',
            title: t(ui('savedSubmitFailed'), {
              defaultValue:
                '草稿已保存，但自动提交审核未通过，请在详情页补全后再提交。',
            }),
            description:
              submitError instanceof ApiClientError && submitError.reason
                ? t(ui(`reason.${submitError.reason}`), {
                    defaultValue: '请检查必填项或审核规则配置后重新提交。',
                  })
                : undefined,
          });
          void navigate(
            {
              pathname:
                mode === 'new'
                  ? `../${result.data.id}`
                  : `../../${result.data.id}`,
              search: location.search,
            },
            { replace: true, relative: 'route' },
          );
          return;
        }
      }
      void refresh();
      toaster.show({
        type: 'success',
        title: t(
          ui(mode === 'copy' ? 'copied' : mode === 'new' ? 'created' : 'saved'),
          { code: result.data.code, sourceCode: row?.code },
        ),
      });
      exit();
    } catch (e) {
      setError(e);
      if (e instanceof ApiClientError && e.status === 400) {
        const fields: Record<string, string> = {
          PURCHASE_PERSON_UNAVAILABLE: 'requesterEmployeeId',
          PURCHASE_UNIT_UNAVAILABLE: 'requestingUnitId',
          PURCHASE_PERSON_UNIT_MISMATCH: 'requestingUnitId',
          PURCHASE_SUPPLIER_CHANGED: 'suggestedSupplierId',
          SUPPLIER_COMPANY_INACTIVE: 'suggestedSupplierId',
          SUPPLIER_GLOBALLY_INACTIVE: 'suggestedSupplierId',
          SUPPLIER_OUTSIDE_SCOPE: 'suggestedSupplierId',
          PURCHASE_LINE_UNAVAILABLE: 'lines',
          PURCHASE_MATERIAL_CHANGED: 'lines',
          SUPPLY_INVALID_UNIT: 'lines',
          SUPPLY_QUANTITY_PRECISION: 'lines',
          SUPPLY_QUANTITY_OVERFLOW: 'lines',
        };
        const violation = (
          e.payload as { error?: { fieldViolations?: { field: string }[] } }
        )?.error?.fieldViolations?.[0]?.field;
        const match =
          violation &&
          /^lines\.(\d+)\.(?:selection(?:\.(.+))?|supplierId)$/.exec(violation);
        const targetLine = match ? draft.lines[Number(match[1])] : undefined;
        const field =
          match && targetLine
            ? `line-${targetLine.id}-${
                match[0].includes('supplierId')
                  ? 'supplier'
                  : match[2] === 'quantity'
                    ? 'quantity'
                    : 'selection'
              }`
            : e.reason
              ? fields[e.reason]
              : undefined;
        if (field) {
          setServerErrors({
            [field]: e.reason?.includes('PRECISION')
              ? 'precision'
              : e.reason?.includes('OVERFLOW')
                ? 'overflow'
                : 'invalidReference',
          });
          setTimeout(
            () =>
              document
                .getElementById(
                  field.startsWith('line-') ? field : `purchase-${field}`,
                )
                ?.focus(),
            0,
          );
        }
      }
      if (e instanceof ApiClientError && [403, 404].includes(e.status))
        void refresh();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const loadLatest = async () => {
    if (!row || busy) return;
    setBusy(true);
    try {
      const response = await api.request<{ data: PurchaseRequest }>({
        path: `procurement/requests/${row.id}`,
        headers: { 'x-page-key': pageKey },
      });
      setLatest(response.data);
      setChoices({});
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const comparison =
    latest && mode === 'edit'
      ? compareContent(
          baseline,
          draft,
          requestContent(latest),
          latest.lines.filter((l) => l.status === 'cancelled').map((l) => l.id),
        )
      : undefined;
  const applyMerge = () => {
    if (
      !latest ||
      !comparison ||
      comparison.conflicts.some((c) => !choices[c.key])
    )
      return;
    setDraft(applyContentMerge(comparison, choices));
    setBaseline(requestContent(latest));
    setRow(latest);
    setLatest(undefined);
    setError(undefined);
    setServerErrors({});
    key.reset();
  };
  const attachmentMetadata = useDemandAttachmentMetadata(
    'procurement',
    mode === 'edit' ? row?.id : undefined,
    [
      ...(draft.attachments ?? []),
      ...(baseline.attachments ?? []),
      ...(latest?.attachments ?? []),
    ],
  );
  const describe = (value: unknown, label: string): string => {
    if (value === null || value === undefined || value === '') return '—';
    if (label === 'attachments' && Array.isArray(value))
      return value.length
        ? value
            .map((item) => {
              const file = item as DemandAttachment;
              const name =
                attachmentMetadata.data?.data.find(
                  (record) => record.id === file.fileId,
                )?.filename ?? t('demandAttachments.unavailable');
              const index = draft.lines.findIndex(
                  (line) => line.id === file.lineId,
                ),
                stored =
                  latest?.lines.find((line) => line.id === file.lineId) ??
                  row?.lines.find((line) => line.id === file.lineId);
              const number = index >= 0 ? index + 1 : stored?.lineNo;
              const belongs = file.lineId
                ? number
                  ? t(ui('lineTitle'), { number })
                  : t('demandAttachments.unavailableLine')
                : t('demandAttachments.document');
              return `${name} · ${belongs} · ${t(file.shareWithGovernance ? 'demandAttachments.shared' : 'demandAttachments.notShared')}`;
            })
            .join('\n')
        : t('demandAttachments.empty');

    if (typeof value === 'string') {
      if (['company', 'requester', 'unit', 'supplier'].includes(label)) {
        const slot = label as 'company' | 'requester' | 'unit' | 'supplier';
        const ref = [
          refs[slot],
          latest?.display[slot],
          row?.display[slot],
        ].find((item) => item?.id === value);
        return ref ? `${ref.code} · ${ref.name}` : t(ui('unavailable'));
      }
      return value;
    }
    if (Array.isArray(value))
      return value
        .map((id, index) => {
          const item =
            draft.lines.find((l) => l.id === id) ??
            latest?.lines.find((l) => l.id === id)?.selectionInput ??
            baseline.lines.find((l) => l.id === id);
          return `${t(ui('lineTitle'), { number: index + 1 })}: ${item ? describe(item, 'lines') : '—'}`;
        })
        .join('\n');
    const line = value as DemandLine,
      s = line.selection;
    const matches = (candidate: DemandLine | undefined) =>
      candidate &&
      s.kind === 'known' &&
      candidate.selection.kind === 'known' &&
      s.skuId === candidate.selection.skuId &&
      s.unitId === candidate.selection.unitId &&
      s.unitRuleId === candidate.selection.unitRuleId;
    const stored = [...(latest?.lines ?? []), ...(row?.lines ?? [])].find(
      (candidate) =>
        candidate.id === line.id && matches(candidate.selectionInput),
    );
    const preview =
      stored ??
      (matches(draft.lines.find((l) => l.id === line.id))
        ? hints[line.id]
        : undefined);
    const name =
      line.originalName ||
      (s.kind === 'unknown'
        ? s.originalName
        : (preview?.materialSnapshot?.name ?? t(ui('known'))));
    return [
      t(ui(s.kind)),
      `${t(ui('originalName'))}: ${name}`,
      `${t(ui('specification'))}: ${line.originalSpecification || (s.kind === 'unknown' ? s.originalSpecification : (preview?.materialSnapshot?.name ?? '—'))}`,
      `${t(ui('quantity'))}: ${s.quantity} ${s.kind === 'unknown' ? s.requestedUnitText : (preview?.materialSnapshot?.unitName ?? '—')}`,
      ...(s.kind === 'known'
        ? [
            `${t(ui('materialCode'))}: ${preview?.materialSnapshot?.code ?? t(ui('unavailable'))}`,
            `${t(ui('packaging'))}: ${preview?.numeratorSnapshot ?? '—'}/${preview?.denominatorSnapshot ?? '—'}`,
          ]
        : []),
      `${t(ui('lineSupplier'))}: ${line.supplierName ?? (line.supplierId ? t(ui('unavailable')) : '—')}`,
      `${t(ui('lineUsage'))}: ${line.usage || '—'}`,
      `${t(ui('lineNotes'))}: ${line.notes || '—'}`,
    ].join('\n');
  };
  const context: FormContext = {
    content: draft,
    hints,
    allowNavigation: guard.allowNavigation,
    setSelection: (id, selection, preview) => {
      setDraft((old) => ({
        ...old,
        lines: old.lines.map((l) => (l.id === id ? { ...l, selection } : l)),
      }));
      setHints((old) => ({ ...old, [id]: preview }));
    },
  };
  const localText = [
    t(ui('company')) + ': ' + (scope?.name ?? row?.display.company?.name ?? ''),
    t(ui('usage')) + ': ' + draft.usage,
    t(ui('neededOn')) + ': ' + (draft.neededOn ?? ''),
    ...draft.lines.map((l, i) => `${i + 1}. ${describe(l, 'lines')}`),
    t('demandAttachments.title') +
      ': ' +
      describe(draft.attachments ?? [], 'attachments'),
    t(ui('notes')) + ': ' + draft.notes,
    t(ui('reason')) + ': ' + reason,
  ].join('\n');
  const identityLabel = (value?: Choice | null) =>
    value ? [value.code, value.name].filter(Boolean).join(' · ') : '—';
  return (
    <>
      <BackButton />
      <PageHeader
        title={title}
        description={t(ui('saveOrSubmitHint'), {
          defaultValue: '填写需求后可直接保存并提交审核，或先保存草稿。',
        })}
      />
      <form
        id='purchase-request-form'
        className='flex max-w-4xl flex-col gap-6'
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        {redirectedFromScope && refs.company && (
          <Alert>
            <AlertDescription>
              当前账号在「{scope?.name ?? scope?.code}」无有效任职，已自动切换至你的任职公司「
              {[refs.company.code, refs.company.name].filter(Boolean).join(' · ')}
              」（如需为其他公司提单，请先在人事管理中配置该公司任职）。
            </AlertDescription>
          </Alert>
        )}
        {Boolean(error) && <ErrorNotice error={error} />}
        {cap.error && (
          <ErrorNotice error={cap.error} retry={() => void cap.refetch()} />
        )}{' '}
        {!allowed && (
          <Alert>
            <AlertDescription>
              {t(
                ui(
                  currentCapability?.reason === 'PURCHASE_ACTION_UNAVAILABLE'
                    ? 'notDraft'
                    : 'forbidden',
                ),
              )}
            </AlertDescription>
          </Alert>
        )}
        {error instanceof ApiClientError && error.status === 409 && row && (
          <Button
            type='button'
            variant='outline'
            disabled={busy || uploading}
            onClick={() => void loadLatest()}
          >
            {t(ui('compareLatest'))}
          </Button>
        )}
        {latest && (
          <Card>
            <CardHeader>
              <CardTitle>{t(ui('conflict'))}</CardTitle>
            </CardHeader>
            <CardContent className='flex flex-col gap-4'>
              {remoteNotDraft ? (
                <>
                  <p>{t(ui('remoteNotDraft'))}</p>
                  <Textarea
                    readOnly
                    aria-label={t(ui('localCopy'))}
                    value={localText}
                    rows={8}
                  />
                </>
              ) : mode === 'copy' ? (
                <>
                  <p>{t(ui('copyHint'))}</p>
                  <Button
                    type='button'
                    variant='outline'
                    onClick={() => {
                      setRow(latest);
                      setLatest(undefined);
                      setError(undefined);
                      key.reset();
                    }}
                  >
                    {t(ui('adoptLatest'))}
                  </Button>
                </>
              ) : (
                comparison && (
                  <>
                    <ConflictChoices
                      conflicts={comparison.conflicts}
                      choices={choices}
                      onChange={(key, value) =>
                        setChoices((old) => ({ ...old, [key]: value }))
                      }
                      describe={describe}
                    />
                    <Button
                      type='button'
                      disabled={comparison.conflicts.some(
                        (c) => !choices[c.key],
                      )}
                      onClick={applyMerge}
                    >
                      {t(ui('applyMerge'))}
                    </Button>
                  </>
                )
              )}
            </CardContent>
          </Card>
        )}
        {terminal && (
          <Textarea
            readOnly
            aria-label={t(ui('localCopy'))}
            value={localText}
            rows={8}
          />
        )}
        <fieldset
          disabled={busy || !allowed || !!terminal || !!remoteNotDraft}
          className='contents'
        >
          <Card>
            <CardHeader>
              <CardTitle>{t(ui('basicInformation'))}</CardTitle>
            </CardHeader>
            <CardContent className='grid gap-4 md:grid-cols-2'>
              <div className='md:col-span-2'>
                <CompanyIdentity
                  company={
                    refs.company ??
                    (scope?.id === draft.subjectId
                      ? scope
                      : (row?.display.company ?? null))
                  }
                  hint={t(ui('identityLockedHint'))}
                />
                {fieldError('subjectId')}
              </div>
              <Field
                data-invalid={!!errors.requesterEmployeeId}
                className='flex flex-col gap-2'
              >
                <FieldLabel htmlFor='purchase-requesterEmployeeId'>
                  {t(ui('requester'))} ({t(ui('requiredToSubmit'))})
                </FieldLabel>
                <div
                  id='purchase-requesterEmployeeId'
                  aria-readonly='true'
                  className='flex min-h-9 items-center rounded-md border bg-muted/30 px-3 text-sm'
                >
                  {identityLabel(refs.requester ?? row?.display.requester)}
                </div>
                {fieldError('requesterEmployeeId')}
              </Field>
              <Field
                data-invalid={!!errors.requestingUnitId}
                className='flex flex-col gap-2'
              >
                <FieldLabel htmlFor='purchase-requestingUnitId'>
                  {t(ui('unit'))} ({t(ui('requiredToSubmit'))})
                </FieldLabel>
                <div
                  id='purchase-requestingUnitId'
                  aria-readonly='true'
                  className='flex min-h-9 items-center rounded-md border bg-muted/30 px-3 text-sm'
                >
                  {identityLabel(refs.unit ?? row?.display.unit)}
                </div>
                {fieldError('requestingUnitId')}
              </Field>
              <Field data-invalid={!!errors.usage} className='md:col-span-2'>
                <FieldLabel htmlFor='purchase-usage'>
                  {t(ui('usage'))} ({t(ui('requiredToSubmit'))})
                </FieldLabel>
                <Textarea
                  id='purchase-usage'
                  value={draft.usage}
                  onChange={(e) => update('usage', e.target.value)}
                  aria-invalid={!!errors.usage}
                />
                {fieldError('usage')}
              </Field>
              {showPageField('businessDate') && (
                <Field>
                  <FieldLabel htmlFor='purchase-businessDate'>
                    {t(ui('businessDate'))}
                  </FieldLabel>
                  <DatePicker
                    id='purchase-businessDate'
                    value={draft.businessDate ?? ''}
                    onChange={(v) => update('businessDate', v || null)}
                    label={t(ui('businessDate'))}
                  />
                </Field>
              )}
              <Field data-invalid={!!errors.neededOn}>
                <FieldLabel htmlFor='purchase-neededOn'>
                  {t(ui('neededOn'))} ({t(ui('requiredToSubmit'))})
                </FieldLabel>
                <DatePicker
                  id='purchase-neededOn'
                  value={draft.neededOn ?? ''}
                  onChange={(v) => update('neededOn', v || null)}
                  label={t(ui('neededOn'))}
                />
                {fieldError('neededOn')}
              </Field>
              {(showPageField('sourceRef') ||
                showPageField('sourceDoc') ||
                showPageField('period')) && (
                <details className='rounded-md border bg-muted/20 px-3 py-2 md:col-span-2'>
                  <summary className='cursor-pointer select-none text-xs font-medium text-muted-foreground'>
                    {t(ui('moreOptionalFields'), {
                      defaultValue: '更多选填信息（来源单据 / 会计期间）',
                    })}
                  </summary>
                  <div className='mt-3 grid gap-4 md:grid-cols-3'>
                    {showPageField('sourceRef') && (
                      <Field>
                        <FieldLabel htmlFor='purchase-sourceRef'>
                          {t(ui('sourceRef'))}
                        </FieldLabel>
                        <Input
                          id='purchase-sourceRef'
                          value={draft.sourceRef ?? ''}
                          onChange={(e) =>
                            update('sourceRef', e.target.value || null)
                          }
                          placeholder={t(ui('sourceRef'))}
                        />
                      </Field>
                    )}
                    {showPageField('sourceDoc') && (
                      <Field>
                        <FieldLabel htmlFor='purchase-sourceDoc'>
                          {t(ui('sourceDoc'))}
                        </FieldLabel>
                        <Input
                          id='purchase-sourceDoc'
                          value={draft.sourceDoc ?? ''}
                          onChange={(e) =>
                            update('sourceDoc', e.target.value || null)
                          }
                          placeholder={t(ui('sourceDoc'))}
                        />
                      </Field>
                    )}
                    {showPageField('period') && (
                      <Field>
                        <FieldLabel htmlFor='purchase-period'>
                          {t(ui('period'))}
                        </FieldLabel>
                        <Input
                          id='purchase-period'
                          value={draft.period ?? ''}
                          onChange={(e) =>
                            update('period', e.target.value || null)
                          }
                          placeholder={t(ui('periodHint'))}
                        />
                      </Field>
                    )}
                  </div>
                </details>
              )}
              {showPageField('notes') && (
                <Field data-invalid={!!errors.notes} className='md:col-span-2'>
                  <FieldLabel htmlFor='purchase-notes'>
                    {t(ui('notes'))}
                  </FieldLabel>
                  <Textarea
                    id='purchase-notes'
                    value={draft.notes}
                    onChange={(e) => update('notes', e.target.value)}
                    aria-invalid={!!errors.notes}
                  />
                  {fieldError('notes')}
                </Field>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <CardTitle>{t(ui('lines'))}</CardTitle>
                <Button
                  type='button'
                  variant='outline'
                  disabled={!draft.subjectId || draft.lines.length >= 100}
                  title={
                    draft.lines.length >= 100 ? t(ui('lineLimit')) : undefined
                  }
                  id='purchase-add-line'
                  onClick={() =>
                    update('lines', [...draft.lines, newLine(draft.subjectId)])
                  }
                >
                  <Plus />
                  {t(ui('addLine'))}
                </Button>
              </div>
              <p className='text-sm text-muted-foreground'>
                {t(ui('lineLimit'))}
              </p>
            </CardHeader>
            <CardContent
              id='purchase-lines'
              tabIndex={-1}
              aria-invalid={!!errors.lines}
              className='flex flex-col gap-4 focus-visible:ring-2 focus-visible:ring-ring'
            >
              {draft.lines.map((line, index) => (
                <LineEditor
                  key={line.id}
                  line={line}
                  index={index}
                  preview={hints[line.id]}
                  error={errors[`line-${line.id}`]}
                  errors={errors}
                  saved={!!row?.lines.some((l) => l.id === line.id)}
                  busy={busy}
                  canUp={index > 0}
                  canDown={index + 1 < draft.lines.length}
                  onMove={(direction) => {
                    const lines = [...draft.lines];
                    [lines[index], lines[index + direction]] = [
                      lines[index + direction],
                      lines[index],
                    ];
                    update('lines', lines);
                  }}
                  onChange={(next) =>
                    update(
                      'lines',
                      draft.lines.map((l) => (l.id === line.id ? next : l)),
                    )
                  }
                  onRemove={async () => {
                    if (
                      draft.attachments?.some((file) => file.lineId === line.id)
                    ) {
                      toaster.show({
                        type: 'error',
                        title: t('demandAttachments.lineHasAttachments'),
                      });
                      return;
                    }
                    if (
                      row?.lines.some((l) => l.id === line.id) &&
                      !(await confirm.ask(
                        t(ui('removeTitle'), {
                          code: row.code,
                          number: index + 1,
                        }),
                        t(ui('removeHint')),
                        t(ui('confirmRemove')),
                      ))
                    )
                      return;
                    update(
                      'lines',
                      draft.lines.filter((l) => l.id !== line.id),
                    );
                    queueMicrotask(() =>
                      document.getElementById('purchase-add-line')?.focus(),
                    );
                  }}
                  onSelect={() =>
                    guard.allowNavigation(
                      () =>
                        void navigate({
                          pathname: `lines/${line.id}/select`,
                          search: location.search,
                        }),
                    )
                  }
                />
              ))}
              {fieldError('lines')}
            </CardContent>
          </Card>
          <DemandAttachments
            domain='procurement'
            requestId={mode === 'edit' ? row?.id : undefined}
            value={draft.attachments ?? []}
            lines={draft.lines.map((line, index) => ({
              id: line.id,
              label: `${t(ui('lineTitle'), { number: index + 1 })} · ${line.originalName || (line.selection.kind === 'unknown' ? line.selection.originalName : '')}`,
            }))}
            onChange={(files) => update('attachments', files)}
            onBusyChange={setUploading}
            disabled={busy || !allowed || !!terminal}
          />
          {mode !== 'new' && (
            <Card>
              <CardHeader>
                <CardTitle>{t(ui('saveNoteTitle'))}</CardTitle>
              </CardHeader>
              <CardContent>
                <Field data-invalid={!!errors.reason}>
                  <FieldLabel htmlFor='purchase-reason'>
                    {t(ui(mode === 'copy' ? 'copyReason' : 'editReason'))} *
                  </FieldLabel>
                  <Textarea
                    id='purchase-reason'
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    aria-required='true'
                    aria-invalid={!!errors.reason}
                  />
                  <FieldDescription>{t(ui('reasonHint'))}</FieldDescription>
                  {fieldError('reason')}
                </Field>
              </CardContent>
            </Card>
          )}
        </fieldset>
        <div className='flex flex-wrap justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={busy || uploading}
            onClick={() => void cancel()}
          >
            {t(ui('cancel'))}
          </Button>
          <Button
            type='submit'
            variant='outline'
            disabled={
              busy ||
              uploading ||
              !allowed ||
              !!terminal ||
              !!remoteNotDraft ||
              !!latest
            }
          >
            {busy && <Spinner />}
            {t(ui(mode === 'new' ? 'saveDraft' : 'save'))}
          </Button>
          {mode !== 'copy' && (
            <Button
              type='button'
              disabled={
                busy ||
                uploading ||
                !allowed ||
                !!terminal ||
                !!remoteNotDraft ||
                !!latest
              }
              onClick={(event) => void submit(event, true)}
            >
              {busy && <Spinner />}
              {t(ui('saveAndSubmit'), { defaultValue: '保存并提交审核' })}
            </Button>
          )}
        </div>
      </form>
      {guard.dialog}
      {confirm.dialog}
      <Outlet context={context} />
    </>
  );
}
