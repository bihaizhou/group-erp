import {
  useDocumentReview,
  executionDomain,
} from '#components/document-review';
import { useRef, useState } from 'react';
import {
  useLocation,
  useNavigate,
  useParams,
  useResolvedPath,
} from 'react-router';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQueryClient } from '@tanstack/react-query';
import { RouteDialog } from '#components/route-dialog';
import {
  approvalDialogClass,
  ApprovalOpinion,
  MobileApprovalSummary,
} from '#components/approval-timeline-mobile';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { useIsMobile } from '#hooks/use-mobile';
import { ActionConfirmation } from '#components/action-confirmation';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Field, FieldLabel, FieldError } from '#components/ui/field';
import { Spinner } from '#components/ui/spinner';
import { formatStockQuantity } from '#lib/stock-quantity';
import {
  useExecutionQuery,
  useExecutionRefresh,
  useRequestKey,
  useLeaveGuard,
  ui,
} from './hooks.js';
import { Loading, ErrorNotice, EmptyState } from './controls.js';
import {
  pageFor,
  isOrder,
  isWarehouse,
  warehouseLabel,
  lineFacts,
  type ExecutionRecord,
  type Capabilities,
} from './model.js';
export default function ExecutionAction() {
  const { id: routeId, documentId, action = '' } = useParams(),
    id = documentId ?? routeId,
    location = useLocation(),
    navigate = useNavigate(),
    ownPath = useResolvedPath('.').pathname,
    config = pageFor(ownPath),
    { t, i18n } = useTranslation(),
    api = useApiClient(),
    cache = useQueryClient(),
    toast = useToaster(),
    refresh = useExecutionRefresh(),
    key = useRequestKey(),
    record = useExecutionQuery<{ data: ExecutionRecord }>(
      `${config.api}/${id}`,
      {},
      !!id,
    ),
    caps = useExecutionQuery<{ data: Capabilities }>(
      `${config.api}/${id}/capabilities`,
      {},
      !!id,
    ),
    [reasonDraft, setReasonDraft] = useState<string | null>(null),
    [quantities, setQuantities] = useState<Record<string, string>>({}),
    [prefilledCloseId, setPrefilledCloseId] = useState(''),
    [attempted, setAttempted] = useState(false),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState(false),
    [conflicted, setConflicted] = useState(false),
    [quantityError, setQuantityError] = useState(false),
    [error, setError] = useState<unknown>(),
    [committed, setCommitted] = useState(false),
    lockRef = useRef(false),
    row = record.data?.data,
    actionLabel = t(ui(`actions.${action}`)),
    mobile = useIsMobile(),
    review =
      (mobile || isWarehouse(config) || isOrder(config)) &&
      (action === 'approve' || action === 'return'),
    showPosting = action === 'post' && isWarehouse(config),
    fields = usePageFieldVisibility(
      review || showPosting
        ? `${config.page}-${documentId ? 'execution-document' : 'detail'}`
        : '',
    ),
    show = (field: string) =>
      !fields.loading && fields.visible('execution.document', field),
    showLine = (field: string) =>
      !fields.loading && fields.visible('execution.document.line', field),
    showAmount =
      isOrder(config) &&
      !row?.linesRestricted &&
      show('currency') &&
      show('totalAmount') &&
      showLine('unitPrice') &&
      showLine('amount'),
    warehouse =
      (review || showPosting) && !show('warehouse')
        ? '—'
        : isWarehouse(config)
          ? warehouseLabel(row?.display.warehouse)
          : row?.display.warehouse?.name,
    routine = ['submit', 'approve', 'post', 'start'].includes(action),
    defaultReason =
      review && action === 'approve'
        ? t('enterprise.inbox.action.approve')
        : routine
          ? row?.reason?.trim() || actionLabel
          : '',
    reason = reasonDraft ?? defaultReason,
    defaultQuantities =
      action === 'closeRemainder' && row
        ? Object.fromEntries(
            row.lines
              .map((line) => {
                const rem = lineFacts(line).remaining;
                return rem && rem !== '0' && !rem.startsWith('-')
                  ? ([line.id, rem] as const)
                  : null;
              })
              .filter(
                (entry): entry is readonly [string, string] => entry !== null,
              ),
          )
        : {};
  if (action === 'closeRemainder' && row && prefilledCloseId !== row.id) {
    setPrefilledCloseId(row.id);
    setQuantities(defaultQuantities);
  }
  const guard = useLeaveGuard(
      !committed &&
        Boolean(
          (reasonDraft !== null && reasonDraft !== defaultReason) ||
          JSON.stringify(quantities) !== JSON.stringify(defaultQuantities),
        ),
      busy,
      ownPath,
    ),
    workflow = useDocumentReview(executionDomain(config.kind), id, action),
    cap = workflow.capability(action, caps.data?.data.actions[action]),
    allowed = cap?.visible && cap.enabled,
    back = { pathname: '..', search: location.search },
    danger = ['cancel', 'closeRemainder'].includes(action);
  const completeRead = async () => {
    const latest = await api.request<{ data: ExecutionRecord }>({
      path: `${config.api}/${id}`,
    });
    cache.setQueryData(['execution', `${config.api}/${id}`, {}], latest);
    void refresh();
    guard.complete();
    void navigate(back, { replace: true, relative: 'route' });
  };
  const post = async () => {
    if (
      lockRef.current ||
      !row ||
      !allowed ||
      record.isFetching ||
      caps.isFetching ||
      committed ||
      conflicted
    )
      return false;
    lockRef.current = true;
    setBusy(true);
    setError(undefined);
    const body = {
      version: row.revision,
      lifecycleVersion: row.lifecycleVersion,
      reason: reason.trim(),
      ...(action === 'closeRemainder'
        ? {
            lines: Object.entries(quantities)
              .filter(([, quantity]) => quantity.trim())
              .map(([lineId, quantity]) => ({ lineId, quantity })),
          }
        : {}),
    };
    try {
      const stageMessage = workflow.intermediate
        ? await workflow.advance(body.reason)
        : undefined;
      const result = workflow.intermediate
        ? undefined
        : await api.request<{
            data: Partial<ExecutionRecord> & {
              id: string;
              stageAdvanced?: boolean;
              nextStageName?: string | null;
            };
          }>({
            path: `${config.api}/${id}/${action}`,
            method: 'POST',
            headers: workflow.headers,
            json: { ...body, requestKey: key.for(body) },
          });
      setCommitted(true);
      workflow.invalidate();
      setConfirm(false);
      if (result)
        cache.setQueryData<{ data: ExecutionRecord }>(
          ['execution', `${config.api}/${id}`, {}],
          (old) =>
            old ? { data: { ...old.data, ...result.data } } : undefined,
        );
      toast.show({
        type: 'success',
        title:
          stageMessage ??
          (result?.data.stageAdvanced
            ? t('enterprise.inbox.stageAdvanced', {
                stage: result.data.nextStageName ?? '',
              })
            : t(ui('actionSucceeded'), { action: actionLabel })),
      });
      try {
        await completeRead();
      } catch (readError) {
        setError(readError);
      }
      return true;
    } catch (writeError) {
      setError(writeError);
      if (writeError instanceof ApiClientError && writeError.status === 409) {
        workflow.invalidate();
        setConflicted(true);
        setConfirm(false);
      }
      return false;
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };
  const validate = () => {
    setAttempted(true);
    if (!reason.trim()) {
      document.getElementById('execution-action-reason')?.focus();
      return;
    }
    if (action === 'closeRemainder') {
      const values = Object.values(quantities).filter((v) => v.trim());
      const invalid =
        !values.length ||
        values.some(
          (value) =>
            !/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/u.test(value) ||
            !/[1-9]/u.test(value),
        );
      setQuantityError(invalid);
      if (invalid) {
        document
          .querySelector<HTMLInputElement>('[id^=execution-close-]')
          ?.focus();
        return;
      }
    }
    if (routine) {
      void post();
      return;
    }
    setConfirm(true);
  };
  const amount = (value: string) =>
    [value, row?.currency].filter(Boolean).join(' ');
  const quantity = (value?: string | null, unit?: string) =>
    value == null
      ? '—'
      : [formatStockQuantity(value, i18n.language), unit]
          .filter(Boolean)
          .join(' ');
  const partner = config.kind === 'purchaseOrders' ? 'supplier' : 'customer';
  return (
    <>
      <RouteDialog
        title={row ? `${actionLabel} · ${row.code}` : actionLabel}
        className={approvalDialogClass}
        description={
          review
            ? undefined
            : showPosting
              ? t(ui('checkBeforePosting'))
              : (warehouse ?? t(ui('loading')))
        }
        beforeClose={() => !lockRef.current && guard.leave()}
        closeTo={back}
        footer={
          !committed &&
          row && (
            <>
              <Button
                variant='outline'
                disabled={busy}
                onClick={() =>
                  void guard.leave().then((ok) => {
                    if (ok) void navigate(back, { relative: 'route' });
                  })
                }
              >
                {t(ui('cancel'))}
              </Button>
              <Button
                variant={danger ? 'destructive' : 'default'}
                disabled={
                  busy ||
                  ((showPosting || review) && fields.loading) ||
                  !allowed ||
                  conflicted ||
                  record.isFetching ||
                  caps.isFetching
                }
                onClick={validate}
              >
                {busy && <Spinner />}
                {actionLabel}
              </Button>
            </>
          )
        }
      >
        {record.isPending || caps.isPending ? (
          <Loading kind='form' />
        ) : record.error || caps.error ? (
          <ErrorNotice
            error={record.error ?? caps.error}
            retry={() => {
              void record.refetch();
              void caps.refetch();
            }}
          />
        ) : workflow.note && !cap?.visible ? (
          workflow.note
        ) : workflow.waiting ? (
          <div role='status'>{t(ui('loading'))}</div>
        ) : !row || !cap?.visible ? (
          <EmptyState type='restricted' />
        ) : (
          <div className='flex flex-col gap-5'>
            {!committed && workflow.note}
            {(review || showPosting) && !committed && !fields.loading && (
              <MobileApprovalSummary
                includeDesktop={isWarehouse(config) || isOrder(config)}
                total={
                  showAmount && row.totalAmount
                    ? `${t(ui('totalAmount'))} ${amount(row.totalAmount)}`
                    : undefined
                }
                fields={[
                  [
                    t(ui(partner)),
                    isOrder(config) && show(partner)
                      ? row.display.partner?.name
                      : undefined,
                  ],
                  [
                    t(ui('warehouse')),
                    show('warehouse') ? warehouse : undefined,
                  ],
                  [
                    t(ui('destinationWarehouse')),
                    config.kind === 'stockTransfers' &&
                    show('destinationWarehouse')
                      ? row.display.destinationWarehouse?.name
                      : undefined,
                  ],
                  [
                    t(ui('occurredOn')),
                    show('occurredOn') ? row.occurredOn : undefined,
                  ],
                  [
                    t(ui('reason')),
                    !showPosting && show('reason') ? row.reason : undefined,
                  ],
                ]}
                lines={
                  row.linesRestricted
                    ? []
                    : row.lines.map((line) => {
                        const material = line.materialSnapshot;
                        const count = config.kind === 'stockCounts';
                        const baseUnit = material.baseUnitName;
                        return {
                          id: line.id,
                          name: showLine('material')
                            ? (material.name ?? '—')
                            : '—',
                          quantity: count
                            ? showLine('countedQuantity')
                              ? `${t(ui('countedQuantity'))} ${quantity(line.actualQuantity, baseUnit)}`
                              : undefined
                            : showLine('quantity')
                              ? quantity(line.quantity, material.unitName)
                              : showLine('baseQuantity')
                                ? quantity(line.baseQuantity, baseUnit)
                                : undefined,
                          note:
                            count && showLine('baselineQuantity')
                              ? `${t(ui('baselineQuantity'))} ${quantity(line.baselineQuantity, baseUnit)}`
                              : showAmount && line.amount
                                ? amount(line.amount)
                                : undefined,
                        };
                      })
                }
              />
            )}
            {!allowed && !committed && (
              <p className='text-sm text-muted-foreground'>
                {t(
                  ui(
                    cap?.reason === 'STOCK_REVIEWERS_STILL_AVAILABLE'
                      ? 'reviewersAvailable'
                      : 'actionUnavailable',
                  ),
                )}
              </p>
            )}
            {!!error && (
              <ErrorNotice
                error={error}
                committed={committed}
                retry={
                  committed || conflicted
                    ? () => {
                        if (lockRef.current) return;
                        lockRef.current = true;
                        setBusy(true);
                        void completeRead()
                          .catch(setError)
                          .finally(() => {
                            lockRef.current = false;
                            setBusy(false);
                          });
                      }
                    : undefined
                }
              />
            )}
            {conflicted && (
              <Button
                variant='outline'
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void Promise.all([record.refetch(), caps.refetch()])
                    .then(([r, c]) => {
                      if (!r.error && !c.error) {
                        setConflicted(false);
                        setError(undefined);
                        key.reset();
                      }
                    })
                    .finally(() => setBusy(false));
                }}
              >
                {t(ui('readAgain'))}
              </Button>
            )}
            {quantityError && (
              <FieldError>{t(ui('quantityInvalid'))}</FieldError>
            )}
            {!committed && (
              <>
                {action === 'closeRemainder' &&
                  row.lines.map((line) => {
                    const remaining = lineFacts(line).remaining;
                    return (
                      <Field key={line.id}>
                        <FieldLabel htmlFor={`execution-close-${line.id}`}>
                          {line.materialSnapshot.name} ·{' '}
                          {t(ui('remainingQuantity'))}:{' '}
                          {formatStockQuantity(
                            remaining ?? line.baseQuantity,
                            i18n.language,
                          )}{' '}
                          {line.materialSnapshot.baseUnitName}
                        </FieldLabel>
                        <Input
                          id={`execution-close-${line.id}`}
                          inputMode='decimal'
                          value={quantities[line.id] ?? ''}
                          disabled={busy}
                          onChange={(event) =>
                            setQuantities((old) => ({
                              ...old,
                              [line.id]: event.target.value,
                            }))
                          }
                        />
                      </Field>
                    );
                  })}
                <ApprovalOpinion
                  id='execution-action-reason'
                  label={t(ui('reason'))}
                  mobileAction={mobile ? action : undefined}
                  value={reason}
                  disabled={busy || !allowed}
                  maxLength={3000}
                  onChange={setReasonDraft}
                  error={
                    attempted && !reason.trim() ? t(ui('required')) : undefined
                  }
                />
              </>
            )}
          </div>
        )}
      </RouteDialog>
      <ActionConfirmation
        open={confirm}
        onOpenChange={setConfirm}
        title={t(ui('confirmAction'), {
          action: actionLabel,
          name: row?.code ?? '',
        })}
        description={
          action === 'start'
            ? t(ui('countStartHint'), {
                name: row?.code,
                warehouse: row?.display.warehouse?.name,
              })
            : t(ui('actionHint'), { warehouse })
        }
        confirmLabel={actionLabel}
        destructive={danger}
        onConfirm={post}
      />
      {guard.dialog}
    </>
  );
}
