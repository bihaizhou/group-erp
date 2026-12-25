import { useDocumentReview } from '#components/document-review';
import { pendingReceipts } from '../receipt.js';
import { formatStockQuantity } from '#lib/stock-quantity';
import { IssueNumber } from '../issue-number.js';
import { currentReturn } from '../../../procurement/requests/current-return.js';
import {
  RequestReturnNote,
  ReturnedStatus,
} from '../../../procurement/requests/request-return.js';
import { DemandAttachments } from '#components/demand-attachments/index';
import {
  DemandGovernance,
  DemandGovernanceLine,
} from '#components/demand-governance/index';
import { useState } from 'react';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
  useResolvedPath,
} from 'react-router';
import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  ApprovalTimeline,
  MobileApprovalBar,
} from '#components/approval-timeline';
import { PageContainer } from '#components/page-container';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { demandDetailCovered } from '#lib/demand-route-queries';
import { PageHeader } from '#components/page-header';
import { BackButton } from '#components/back-button';
import { DocumentComments } from '#components/document-comments';
import { RouteChildPage } from '#components/route-child-page';
import { Button } from '#components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#components/ui/dropdown-menu';
import { LongText } from '#components/long-text';
import { ReviewAudit } from '#components/review-audit';
import {
  ui,
  useRequest,
  useCapabilities,
  useIssueQuery,
  useIssueRefresh,
  useIssueError,
  useIssueReturnFocus,
  useConfirm,
} from '../hooks.js';
import {
  Loading,
  ErrorNotice,
  IssueStatus,
  Identification,
  RefreshButton,
  Pagination,
} from '../controls.js';
import {
  transitions,
  type Page,
  type Audit,
  type IssueRequest,
  type StoredLine,
  type Submission,
  type Action,
} from '../model.js';
export interface DetailContext {
  recordId: string;
  readonly: boolean;
}
export default function RequestDetail() {
  const { t, i18n } = useTranslation(),
    { requestId, relatedId } = useParams(),
    ownPath = useResolvedPath('.').pathname,
    related = ownPath.includes('/related/'),
    location = useLocation(),
    navigate = useNavigate(),
    message = useIssueError(),
    refresh = useIssueRefresh(),
    api = useApiClient(),
    toast = useToaster(),
    { session } = useAuthentication(),
    confirm = useConfirm(),
    pageFields = usePageFieldVisibility(
      related
        ? 'requisitions-requests-related'
        : 'requisitions-requests-detail',
    ),
    [receiving, setReceiving] = useState(false),
    [receiveError, setReceiveError] = useState<unknown>();
  const covered = demandDetailCovered(location.pathname, ownPath),
    source = useRequest(related ? requestId : undefined),
    linked =
      !related ||
      (!source.error &&
        !!source.data?.data.display.relatedRequests.some(
          (r) => r.id === relatedId,
        )),
    id = related ? relatedId : requestId;
  useIssueReturnFocus(ownPath, `issue-detail-title-${id}`);
  const data = useRequest(!covered && linked ? id : undefined),
    caps = useCapabilities(!covered && !related ? id : undefined),
    row = data.data?.data;
  const workflow = useDocumentReview(
    'requisition',
    !covered && row?.status === 'pending' ? row.id : undefined,
  );
  const terminal =
    data.error instanceof ApiClientError &&
    [401, 403, 404].includes(data.error.status);
  const error = data.error ?? source.error ?? caps.error;
  const actionKey = (action: string) =>
    action === 'update'
      ? 'edit'
      : action === 'cancel'
        ? 'cancelRequest'
        : action;
  const capsFor = (action: Action) => {
    const cap = workflow.capability(action, caps.data?.data.actions[action]);
    // A scoped action can be unavailable for this row even when the user
    // has the general grant. Do not advertise another applicant's controls.
    if (cap?.reason === 'ISSUE_NOT_FOUND')
      return { cap: undefined, enabled: false, hint: undefined };
    const current =
      !!row &&
      caps.data?.data.recordRevision === row.revision &&
      caps.data?.data.lifecycleVersion === row.lifecycleVersion;
    const enabled = !caps.error && !!cap?.enabled && current;
    const hint =
      cap?.visible && !enabled
        ? !current && caps.isFetching
          ? t(ui('loading'))
          : cap.reason && current
            ? message(
                new ApiClientError('Unavailable', {
                  status: 400,
                  reason: cap.reason,
                  method: 'GET',
                  url: '/requisitions/requests',
                }),
              )
            : t(ui('conflict'))
        : undefined;
    return { cap, enabled, hint };
  };
  const returned = currentReturn(row);
  const prioritizeEdit =
    !!returned && capsFor('update').enabled && !!capsFor('update').cap?.visible;
  const operation = (action: Action) => {
    const { cap, enabled, hint } = capsFor(action);
    if (!cap?.visible) return null;
    const href =
      action === 'update'
        ? 'edit'
        : action === 'copy'
          ? 'copy'
          : `actions/${action}`;
    return (
      <div
        key={action}
        className={
          row?.status === 'pending' &&
          (action === 'approve' || action === 'return')
            ? 'hidden min-w-0 flex-col gap-1 md:flex'
            : 'flex min-w-0 flex-col gap-1'
        }
      >
        <Button
          className='max-md:min-h-10'
          disabled={!enabled}
          title={hint}
          variant={
            enabled &&
            (prioritizeEdit
              ? action === 'update'
              : action === 'submit' || action === 'approve')
              ? 'default'
              : 'outline'
          }
          nativeButton={enabled ? false : undefined}
          render={
            enabled ? (
              <Link to={{ pathname: href, search: location.search }} />
            ) : undefined
          }
        >
          {t(ui(actionKey(action)))}
        </Button>
      </div>
    );
  };
  const actionHints =
    related ||
    caps.isFetching ||
    caps.error ||
    (['update', ...transitions, 'copy'] as Action[]).some(
      (action) => capsFor(action).enabled,
    )
      ? []
      : [
          ...new Set(
            (['update', ...transitions, 'copy'] as Action[])
              .filter(
                (action) =>
                  capsFor(action).cap?.reason !== 'ISSUE_ACTION_UNAVAILABLE',
              )
              .map((action) => capsFor(action).hint)
              .filter((hint): hint is string => !!hint),
          ),
        ];
  const { can: canCreateWarehouseOutbound } = useCan({
    resource: { type: 'composite', id: 'warehouse.documents' },
    action: 'create',
  });
  const outstanding = pendingReceipts(row?.lines ?? []),
    canCreateIssueOutbound =
      !related &&
      !!row &&
      row.status === 'approved' &&
      row.fulfillmentStatus !== 'issued' &&
      row.fulfillmentStatus !== 'received' &&
      canCreateWarehouseOutbound,
    canReceive =
      !!row &&
      row.status === 'approved' &&
      row.recipientAccountId === session?.user.id &&
      outstanding.length > 0,
    receive = async () => {
      if (!row || !canReceive || receiving) return;
      if (
        !(await confirm.ask(
          t(ui('receiveTitle')),
          <>
            {t(ui('receiveHint'))}
            <span className='mt-2 block max-h-[35dvh] divide-y overflow-y-auto rounded-md border text-left text-foreground'>
              {outstanding.map(({ line, quantity }) => (
                <span
                  key={line.id}
                  className='flex flex-wrap items-center justify-between gap-2 p-3'
                >
                  <span className='min-w-0 flex-1 basis-36 wrap-anywhere'>
                    {line.materialSnapshot?.name ?? line.originalName}
                    <span className='block text-xs text-muted-foreground'>
                      {line.materialSnapshot?.code}
                    </span>
                  </span>
                  <strong className='wrap-anywhere tabular-nums'>
                    {formatStockQuantity(quantity, i18n.language)}{' '}
                    {line.materialSnapshot?.baseUnitName}
                  </strong>
                </span>
              ))}
            </span>
          </>,
          t(ui('receive')),
          { cancel: t(ui('cancel')), variant: 'default' },
        ))
      )
        return;
      setReceiving(true);
      setReceiveError(undefined);
      try {
        await api.request({
          path: `requisitions/requests/${row.id}/receive`,
          method: 'POST',
          json: {
            version: row.revision,
            note: t(ui('receiveNote')),
            expectedLines: outstanding.map(({ line, quantity }) => ({
              id: line.id,
              quantity,
            })),
          },
        });
        toast.show({ type: 'success', title: t(ui('receiveDone')) });
        await refresh();
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 409) {
          await refresh();
          toast.show({ type: 'error', title: t(ui('receiptChanged')) });
        } else setReceiveError(error);
      } finally {
        setReceiving(false);
      }
    };
  const actionList = (['update', ...transitions, 'copy'] as Action[]).filter(
      (action) => capsFor(action).cap?.visible,
    ),
    enabledActions = actionList.filter((action) => capsFor(action).enabled),
    disabledActions = actionList.filter((action) => !capsFor(action).enabled),
    // A background permission refresh alone must not open a disabled-only menu.
    showActions = !related && enabledActions.length > 0;
  const title = t(ui('title'));
  return (
    <RouteChildPage>
      <PageContainer>
        <BackButton />
        <PageHeader
          title={
            <span
              id={`issue-detail-title-${id}`}
              tabIndex={-1}
              className='[overflow-wrap:anywhere] max-md:outline-none md:focus-visible:ring-2 md:focus-visible:ring-ring'
            >
              {title}
            </span>
          }
          description={
            row ? (
              <span className='font-mono text-xs break-all text-muted-foreground max-md:tracking-tight max-md:select-all'>
                {row.status === 'approved' ? (
                  <IssueNumber code={row.code} />
                ) : (
                  row.code
                )}
              </span>
            ) : undefined
          }
          actions={
            row && !terminal ? (
              <RefreshButton
                busy={data.isFetching || caps.isFetching}
                onClick={() => void refresh()}
              />
            ) : undefined
          }
        />
        {error && (
          <ErrorNotice
            error={error}
            retry={() => {
              if (!covered && linked) void data.refetch();
              if (related) void source.refetch();
              if (!covered && !related) void caps.refetch();
            }}
          />
        )}
        {related && !linked && source.data ? (
          <p>{t(ui('relatedUnavailable'))}</p>
        ) : !row && !error && (!covered || !linked) ? (
          <Loading kind='detail' />
        ) : row && !terminal ? (
          <div className='flex flex-col gap-4 md:gap-6'>
            {(showActions || canCreateIssueOutbound) && (
              <div
                className={
                  !canCreateIssueOutbound &&
                  !disabledActions.length &&
                  row.status === 'pending' &&
                  enabledActions.every((a) => a === 'approve' || a === 'return')
                    ? 'hidden flex-wrap items-center gap-2 md:flex'
                    : 'flex flex-wrap items-center gap-2'
                }
              >
                {enabledActions.map(operation)}
                {canCreateIssueOutbound && row ? (
                  <Button
                    nativeButton={false}
                    render={
                      <Link
                        to={`/functions/warehouse/outbounds/new?subjectId=${encodeURIComponent(row.subjectId)}&kind=issue&sourceId=${encodeURIComponent(row.id)}`}
                      />
                    }
                  >
                    {t(ui('goWarehouseIssue'))}
                  </Button>
                ) : null}
                {disabledActions.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button variant='outline' className='max-md:min-h-10' />
                      }
                    >
                      {t(ui('more'))}
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align='start'
                      className='w-72 max-w-[calc(100vw-2rem)]'
                    >
                      {disabledActions.map((action) => (
                        <DropdownMenuItem
                          key={action}
                          disabled
                          className='flex-col items-start gap-1 whitespace-normal py-2 data-disabled:opacity-100'
                        >
                          <span className='font-medium'>
                            {t(ui(actionKey(action)))}
                          </span>
                          <span className='text-xs text-muted-foreground'>
                            {capsFor(action).hint}
                          </span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )}
            {workflow.note}
            {actionHints.length > 0 && (
              <ul className='flex flex-col gap-1 text-xs text-muted-foreground'>
                {actionHints.map((hint) => (
                  <li key={hint}>{hint}</li>
                ))}
              </ul>
            )}
            <div className='flex flex-wrap items-center gap-3'>
              {returned ? (
                <ReturnedStatus />
              ) : (
                <IssueStatus state={row.status} />
              )}
              <Identification
                value={row.identificationStatus}
                lineCount={row.lines.length}
              />
              <span className='text-sm text-muted-foreground'>
                {t(ui('fulfillment'))}:{' '}
                {t(
                  ui(
                    row.fulfillmentStatus === 'open'
                      ? 'fulfillmentOpen'
                      : row.fulfillmentStatus === 'partial'
                        ? 'fulfillmentPartial'
                        : row.fulfillmentStatus === 'issued'
                          ? 'fulfillmentIssued'
                          : 'fulfillmentReceived',
                  ),
                )}
              </span>
              {canReceive && (
                <Button disabled={receiving} onClick={() => void receive()}>
                  {receiving ? t(ui('loading')) : t(ui('receive'))}
                </Button>
              )}
            </div>
            {receiveError ? (
              <ErrorNotice error={receiveError} retry={() => void receive()} />
            ) : null}
            <RequestReturnNote decision={returned} />
            {related && (
              <p className='text-sm text-muted-foreground'>
                {t(ui('relatedReadOnly'))}
              </p>
            )}
            <section className='flex flex-col gap-4 max-md:rounded-xl max-md:border max-md:bg-card max-md:p-4'>
              <h2 className='text-base font-medium'>{t(ui('detail'))}</h2>
              <RequestInformation
                row={row}
                visible={(field) => pageFields.visible('issue.request', field)}
              />
            </section>
            <section className='flex flex-col gap-4'>
              <h2 className='text-base font-medium'>{t(ui('lines'))}</h2>
              <DemandGovernance
                domain='requisitions'
                request={row}
                readonly={related}
              >
                <DemandLines lines={row.lines} />
              </DemandGovernance>
            </section>
            {confirm.dialog}
            <DemandAttachments
              domain='requisitions'
              requestId={row.id}
              value={row.attachments ?? []}
              lines={row.lines.map((line) => ({
                id: line.id,
                label: t(ui('lineTitle'), { number: line.lineNo }),
              }))}
            />
            <section className='flex flex-col gap-4'>
              <h2 className='text-base font-medium'>{t(ui('submission'))}</h2>
              {row.versions.length === 0 ? (
                <p className='text-sm text-muted-foreground'>
                  {t(ui('noSubmission'))}
                </p>
              ) : (
                <div className='flex flex-col gap-4'>
                  {row.versions.map((version) => (
                    <div
                      key={version.id}
                      className='flex flex-col gap-4 rounded-lg border p-4'
                    >
                      <Link
                        className='text-primary underline underline-offset-4'
                        to={{
                          pathname: `versions/${version.id}`,
                          search: location.search,
                        }}
                      >
                        {t(ui('viewVersion'))} {version.contentVersion}
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <ReviewAudit
              tasks={row.reviewTasks}
              accounts={row.display.accounts}
              versionNumber={(versionId) =>
                row.versions.find((version) => version.id === versionId)
                  ?.contentVersion
              }
              ruleRevision={(versionId) => {
                const sources = row.versions.find(
                  (version) => version.id === versionId,
                )?.payload?.parameterSnapshot?.sources;
                return sources
                  ? Object.values(sources)[0]?.revision
                  : undefined;
              }}
            />
            <History requestId={row.id} recent={row.recentHistory} />
            {row.status !== 'draft' && (
              <ApprovalTimeline domain='requisition' entityId={row.id} />
            )}
            <DocumentComments
              entityType='materialIssueRequest'
              entityId={row.id}
              subjectId={row.subjectId}
            />
            <MobileApprovalBar
              visible={
                !related &&
                row.status === 'pending' &&
                (capsFor('approve').enabled || capsFor('return').enabled)
              }
              onApprove={
                capsFor('approve').enabled
                  ? () =>
                      void navigate({
                        pathname: 'actions/approve',
                        search: location.search,
                      })
                  : undefined
              }
              onReject={
                capsFor('return').enabled
                  ? () =>
                      void navigate({
                        pathname: 'actions/return',
                        search: location.search,
                      })
                  : undefined
              }
            />
          </div>
        ) : null}
      </PageContainer>
      {linked && (
        <Outlet
          context={
            { recordId: id ?? '', readonly: related } satisfies DetailContext
          }
        />
      )}
    </RouteChildPage>
  );
}
export function RequestInformation({
  row,
  snapshot,
  visible,
}: {
  row: IssueRequest;
  snapshot?: Submission;
  visible?: (field: string) => boolean;
}) {
  const { t, i18n } = useTranslation(),
    head = snapshot?.payload.head ?? row,
    refs = snapshot
      ? {
          company: snapshot.payload.company,
          requester: snapshot.payload.requester,
          recipient: snapshot.payload.recipient,
          unit: snapshot.payload.unit,
          purpose: undefined,
        }
      : row.display;
  return (
    <dl className='flex flex-col gap-3 md:gap-4'>
      {[
        ['company', refs.company?.name],
        ['requester', refs.requester?.name],
        ['recipient', refs.recipient?.name],
        ['unit', refs.unit?.name],
        [
          'neededOn',
          head.neededOn
            ? new Date(`${head.neededOn}T12:00:00`).toLocaleDateString(
                i18n.language,
              )
            : '',
        ],
        [
          'purpose',
          snapshot
            ? (head.purposeSnapshot as { name?: string } | undefined)?.name
            : row.display.purpose?.name,
        ],
        ['usage', head.usage],
        ['notes', head.notes],
      ]
        .filter(([key]) => visible?.(key!) ?? true)
        .map(([key, value]) => (
          <div
            key={key}
            data-empty={!snapshot && !value ? true : undefined}
            className='grid min-w-0 grid-cols-[5rem_minmax(0,1fr)] gap-2 max-md:data-empty:hidden sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4'
          >
            <dt className='text-sm text-muted-foreground'>{t(ui(key!))}</dt>
            <dd className='text-sm break-words'>
              {value ? (
                <LongText>{String(value)}</LongText>
              ) : snapshot &&
                (['company', 'requester', 'recipient', 'unit'].includes(key!) ||
                  (key === 'purpose' && head.purposeId)) ? (
                t(ui('nameNotRecorded'))
              ) : (
                '—'
              )}
            </dd>
          </div>
        ))}
    </dl>
  );
}
export function DemandLines({ lines }: { lines: StoredLine[] }) {
  const { t } = useTranslation();
  return (
    <div className='flex flex-col gap-4'>
      {lines.map((line, i) => (
        <div
          key={line.id}
          className='flex flex-col gap-4 rounded-lg border p-4'
        >
          <div className='flex flex-wrap gap-2'>
            <h3 className='font-medium'>
              {t(ui('lineTitle'), { number: i + 1 })}
            </h3>
            {line.status === 'cancelled' ? (
              <span className='text-sm text-muted-foreground'>
                {t(ui('lineCancelled'))}
              </span>
            ) : (
              <Identification value={line.identificationStatus} />
            )}
          </div>
          <dl className='flex flex-col gap-4 text-sm'>
            {[
              ['materialCode', line.materialSnapshot?.code],
              ['standardName', line.materialSnapshot?.standardName],
              [
                'specification',
                line.materialSnapshot?.name ?? line.originalSpecification,
              ],
              ['originalName', line.originalName],
              ['quantity', line.requestedQuantity],
              [
                'requestedUnit',
                line.materialSnapshot?.unitName ?? line.requestedUnitText,
              ],
              [
                'packaging',
                line.numeratorSnapshot
                  ? `${line.numeratorSnapshot}/${line.denominatorSnapshot}`
                  : '',
              ],
              [
                'baseQuantity',
                line.baseQuantity
                  ? `${line.baseQuantity} ${line.materialSnapshot?.baseUnitName ?? ''}`
                  : '',
              ],
              ['issuedQuantity', line.issuedQuantity],
              ['receivedQuantity', line.receivedQuantity],
              ['returnedQuantity', line.returnedQuantity],
              ['lineUsage', line.usage],
              ['lineNotes', line.notes],
            ].map(([key, value]) => (
              <div
                key={key}
                className='grid min-w-0 gap-2 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4'
              >
                <dt className='text-muted-foreground'>{t(ui(key!))}</dt>
                <dd
                  data-figure={
                    key === 'quantity'
                      ? 'key'
                      : key?.endsWith('Quantity')
                        ? 'value'
                        : undefined
                  }
                >
                  {value ? <LongText>{value}</LongText> : '—'}
                </dd>
              </div>
            ))}
          </dl>
          <DemandGovernanceLine line={line} />
        </div>
      ))}
    </div>
  );
}
function History({
  requestId,
  recent,
}: {
  requestId: string;
  recent?: Audit[];
}) {
  const { t, i18n } = useTranslation(),
    [page, setPage] = useState(1),
    result = useIssueQuery<Page<Audit>>(`requests/${requestId}/history`, {
      page,
      pageSize: 20,
    });
  const fresh =
    page === 1 &&
    recent?.[0] &&
    !result.data?.data.some((a) => a.id === recent[0].id)
      ? recent
      : [];
  const rows = [...(fresh ?? []), ...(result.data?.data ?? [])].slice(0, 20);
  return (
    <section className='flex flex-col gap-4'>
      <h2 className='text-base font-medium'>{t(ui('history'))}</h2>
      {result.error ? (
        <ErrorNotice error={result.error} retry={() => void result.refetch()} />
      ) : result.isPending ? (
        <Loading kind='detail' />
      ) : !rows.length ? (
        <p className='text-sm text-muted-foreground'>{t(ui('noHistory'))}</p>
      ) : (
        <>
          <div className='flex flex-col gap-4'>
            {rows.map((item) => (
              <div
                key={item.id}
                className='flex flex-col gap-2 rounded-lg border p-4 text-sm'
              >
                <p className='font-medium'>
                  {t(
                    ui(
                      item.operation === 'create'
                        ? 'createTitle'
                        : item.operation === 'copy'
                          ? 'copiedAudit'
                          : item.operation === 'update'
                            ? 'edit'
                            : item.operation === 'cancel'
                              ? 'cancelRequest'
                              : item.operation,
                    ),
                  )}{' '}
                  · {item.actor?.name ?? t(ui('unavailable'))} ·{' '}
                  {new Date(item.createdAt).toLocaleString(i18n.language)}
                </p>
                <LongText>
                  {item.reason === 'create' ? '—' : item.reason}
                </LongText>
              </div>
            ))}
          </div>
          <Pagination
            page={page}
            total={(result.data?.meta.total ?? 0) + (fresh?.length ?? 0)}
            onPage={setPage}
            busy={result.isFetching}
          />
        </>
      )}
    </section>
  );
}
