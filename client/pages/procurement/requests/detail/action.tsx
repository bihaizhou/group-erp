import { useDocumentReview } from '#components/document-review';
import { useRef, useState, type FormEvent } from 'react';
import {
  useLocation,
  useNavigate,
  useParams,
  useResolvedPath,
} from 'react-router';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { RouteDialog } from '#components/route-dialog';
import {
  approvalDialogClass,
  ApprovalOpinion,
  MobileRequestSummary,
} from '#components/approval-timeline-mobile';
import { useIsMobile } from '#hooks/use-mobile';
import { Button } from '#components/ui/button';
import { Spinner } from '#components/ui/spinner';
import { LongText } from '#components/long-text';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import {
  ui,
  useRequest,
  useCapabilities,
  usePurchaseRefresh,
  useRequestKey,
  useLeaveGuard,
  useConfirm,
} from '../hooks.js';
import { ErrorNotice, Loading, PurchaseStatus } from '../controls.js';
import {
  transitions,
  type Transition,
  type PurchaseRequest,
} from '../model.js';
import { DemandLines } from './index.js';
export default function PurchaseAction() {
  const { requestId, transition } = useParams(),
    { t } = useTranslation(),
    record = useRequest(requestId),
    caps = useCapabilities(requestId);
  const [ready, setReady] = useState<PurchaseRequest>();
  if (
    !ready &&
    record.data &&
    !record.isFetching &&
    caps.data &&
    !caps.isFetching
  )
    setReady(record.data.data);
  const valid = transitions.includes(transition as Transition);
  if (!valid || record.error || caps.error || !ready)
    return (
      <RouteDialog
        title={t(
          ui(
            valid
              ? transition === 'cancel'
                ? 'cancelRequest'
                : transition!
              : 'actionUnavailable',
          ),
        )}
      >
        {record.error || caps.error ? (
          <ErrorNotice
            error={record.error ?? caps.error}
            retry={() => {
              void record.refetch();
              void caps.refetch();
            }}
          />
        ) : !valid ? (
          <p>{t(ui('actionUnavailable'))}</p>
        ) : (
          <Loading />
        )}
      </RouteDialog>
    );
  return (
    <ActionBody
      key={`${requestId}-${transition}`}
      initial={ready}
      transition={transition as Transition}
    />
  );
}
function ActionBody({
  initial,
  transition,
}: {
  initial: PurchaseRequest;
  transition: Transition;
}) {
  const { t } = useTranslation(),
    api = useApiClient(),
    navigate = useNavigate(),
    location = useLocation(),
    path = useResolvedPath('.').pathname,
    toaster = useToaster(),
    refresh = usePurchaseRefresh(),
    key = useRequestKey(),
    confirm = useConfirm(),
    pageFields = usePageFieldVisibility(
      path.includes('/governance/')
        ? 'procurement-requests-source-action'
        : 'procurement-requests-action',
    );
  const [row, setRow] = useState(initial),
    [reason, setReason] = useState(''),
    [invalid, setInvalid] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [latest, setLatest] = useState<PurchaseRequest>();
  const busyRef = useRef(false),
    guard = useLeaveGuard(!!reason.trim(), busy, path),
    cap = useCapabilities(initial.id),
    workflow = useDocumentReview('pr', initial.id, transition),
    allowed = workflow.capability(
      transition,
      cap.data?.data.actions[transition],
    );
  const sameVersion =
    cap.data?.data.recordRevision === row.revision &&
    cap.data?.data.lifecycleVersion === row.lifecycleVersion;
  const terminal =
    error instanceof ApiClientError && [401, 403, 404].includes(error.status);
  const mobile = useIsMobile();
  const review =
    mobile && (transition === 'approve' || transition === 'return');
  const reviewFields = usePageFieldVisibility(
    review ? 'procurement-requests-detail' : '',
  );
  const loadingFields = pageFields.loading || reviewFields.loading;
  const show = (field: string) =>
    !pageFields.loading && pageFields.visible('purchase.request', field);
  const action = transition === 'cancel' ? 'cancelRequest' : transition;
  const actionLabel = t(
    ui(transition === 'cancel' ? 'cancelThisRequest' : action),
  );
  const title =
      !mobile && show('code')
        ? t(ui(`${action}Title`), { code: row.code })
        : actionLabel,
    snapshot = row.versions.find((v) => v.id === row.submittedVersionId);
  const back = () =>
    void navigate(
      { pathname: '..', search: location.search },
      { relative: 'route', replace: true },
    );
  const close = async () => {
    if (await guard.leave()) back();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (
      busyRef.current ||
      loadingFields ||
      !allowed?.enabled ||
      !!cap.error ||
      !sameVersion ||
      terminal ||
      latest
    )
      return;
    setInvalid(true);
    if (!reason.trim() || reason.trim().length > 3000) {
      document.getElementById('purchase-action-reason')?.focus();
      return;
    }
    if (
      ['return', 'withdraw', 'revise', 'cancel'].includes(transition) &&
      !(await confirm.ask(
        title,
        t(ui('invalidateHint')),
        t(
          ui(
            `confirm${transition === 'cancel' ? 'CancelRequest' : transition[0].toUpperCase() + transition.slice(1)}`,
          ),
        ),
      ))
    )
      return;
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    const values = {
      version: row.revision,
      lifecycleVersion: row.lifecycleVersion,
      reason: reason.trim(),
    };
    try {
      const stageMessage = workflow.intermediate
        ? await workflow.advance(values.reason)
        : undefined;
      if (!workflow.intermediate) {
        await api.request<{ data: PurchaseRequest }>({
          path: `procurement/requests/${row.id}/${transition}`,
          method: 'POST',
          headers: workflow.headers,
          json: { ...values, requestKey: key.for(values) },
        });
      }
      workflow.invalidate();
      guard.complete();
      void refresh();
      toaster.show({
        type: 'success',
        title:
          stageMessage ??
          t(
            ui(`${transition === 'cancel' ? 'cancelRequest' : transition}Done`),
            { code: row.code },
          ),
      });
      back();
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409)
        workflow.invalidate();
      setError(e);
      if (e instanceof ApiClientError && [403, 404].includes(e.status))
        void refresh();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const load = async () => {
    setBusy(true);
    try {
      const response = await api.request<{ data: PurchaseRequest }>({
        path: `procurement/requests/${row.id}`,
      });
      setLatest(response.data);
      await cap.refetch();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (loadingFields)
    return (
      <RouteDialog title={title} beforeClose={() => guard.leave()}>
        <Loading />
      </RouteDialog>
    );
  return (
    <>
      <RouteDialog
        title={title}
        className={`md:max-w-md ${approvalDialogClass}`}
        beforeClose={() => guard.leave()}
        footer={
          <>
            <Button
              variant='outline'
              disabled={busy}
              onClick={() => void close()}
            >
              {t(ui(transition === 'cancel' ? 'backToRequest' : 'cancel'))}
            </Button>
            <Button
              form='purchase-action-form'
              type='submit'
              disabled={
                busy ||
                !allowed?.enabled ||
                !sameVersion ||
                !!terminal ||
                !!latest
              }
            >
              {busy && <Spinner />}
              {actionLabel}
            </Button>
          </>
        }
      >
        <form
          id='purchase-action-form'
          className='flex flex-col gap-4'
          noValidate
          onSubmit={(e) => void submit(e)}
        >
          {show('status') && <PurchaseStatus state={row.status} />}
          {mobile && show('code') && (
            <p className='font-mono text-xs tracking-tight break-all text-muted-foreground select-all'>
              {row.code}
            </p>
          )}
          {workflow.note}
          {review ? (
            <MobileRequestSummary
              domain='procurement'
              fields={reviewFields}
              ui={ui}
              requester={
                snapshot
                  ? snapshot.payload.requester?.name
                  : row.display.requester?.name
              }
              neededOn={
                snapshot ? snapshot.payload.head.neededOn : row.neededOn
              }
              usage={
                show('usage')
                  ? (snapshot?.payload.head.usage ?? row.usage)
                  : undefined
              }
              lines={snapshot?.payload.lines}
            />
          ) : (
            <>
              {show('requester') && (
                <p className='text-sm'>
                  {row.display.requester?.name ?? t(ui('unavailable'))}
                </p>
              )}
              {show('usage') && (
                <LongText>{snapshot?.payload.head.usage ?? row.usage}</LongText>
              )}
            </>
          )}
          {snapshot && (
            <Collapsible>
              <CollapsibleTrigger
                render={
                  <Button
                    variant='outline'
                    type='button'
                    className='max-md:min-h-11 max-md:w-full max-md:whitespace-normal'
                  />
                }
              >
                {review && (
                  <>
                    {t('enterprise.inbox.showLines', {
                      total: snapshot.payload.lines.length,
                    })}{' '}
                    ·{' '}
                  </>
                )}
                {t(ui('version'))} {snapshot.contentVersion}
              </CollapsibleTrigger>
              <CollapsibleContent className='mt-3'>
                <DemandLines lines={snapshot.payload.lines} />
              </CollapsibleContent>
            </Collapsible>
          )}
          {transition === 'reassign' && (
            <p className='text-sm text-muted-foreground'>
              {t(ui('reassignHint'))}
            </p>
          )}
          {Boolean(error) && <ErrorNotice error={error} />}
          {cap.error && (
            <ErrorNotice error={cap.error} retry={() => void cap.refetch()} />
          )}{' '}
          {(!sameVersion ||
            (error instanceof ApiClientError && error.status === 409)) && (
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={() => void load()}
            >
              {t(ui('compareLatest'))}
            </Button>
          )}
          {latest && (
            <div className='flex flex-col gap-4 rounded-lg border p-4'>
              <p>{t(ui('conflict'))}</p>
              <p>
                {show('code') && latest.code}{' '}
                {show('status') && t(ui(latest.status))}
              </p>
              {show('usage') && (
                <LongText>
                  {latest.versions.find(
                    (v) => v.id === latest.submittedVersionId,
                  )?.payload.head.usage ?? latest.usage}
                </LongText>
              )}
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
            </div>
          )}
          {!allowed?.enabled && (
            <p className='text-sm text-muted-foreground'>
              {t(
                ui(
                  sameVersion && allowed?.reason === 'PURCHASE_ALREADY_ORDERED'
                    ? 'orderedBeforeCancel'
                    : 'actionUnavailable',
                ),
              )}
            </p>
          )}
          <ApprovalOpinion
            id='purchase-action-reason'
            label={t(ui('actionReason'))}
            mobileAction={mobile ? transition : undefined}
            description={t(ui('reasonHint'))}
            value={reason}
            disabled={busy || !!terminal}
            onChange={setReason}
            error={
              invalid && (!reason.trim() || reason.trim().length > 3000)
                ? t(ui('reasonLength'))
                : undefined
            }
          />
        </form>
      </RouteDialog>
      {guard.dialog}
      {confirm.dialog}
    </>
  );
}
