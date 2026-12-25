import {
  useDocumentReview,
  executionDomain,
} from '#components/document-review';
import { useState } from 'react';
import { ApiClientError } from '@nocobase/app-client';
import { IssueNumber } from '../requisitions/requests/issue-number.js';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { FrozenReviewContext } from './review-context.js';
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
  useResolvedPath,
} from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import {
  Plus,
  History,
  FileCheck2,
  MoreHorizontal,
  Printer,
} from 'lucide-react';
import {
  ApprovalTimeline,
  MobileApprovalBar,
} from '#components/approval-timeline';
import { BackButton } from '#components/back-button';
import { DocumentComments } from '#components/document-comments';
import { printExecutionDocument } from '#lib/erp-print';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { RouteChildPage } from '#components/route-child-page';
import { Button } from '#components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '#components/ui/card';
import { Alert, AlertDescription } from '#components/ui/alert';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '#components/ui/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { formatStockQuantity } from '#lib/stock-quantity';
import {
  useExecutionQuery,
  useExecutionCan,
  useReturnFocus,
  ui,
} from './hooks.js';
import {
  Loading,
  Pagination,
  ErrorNotice,
  EmptyState,
  RecordStatus,
  RefreshButton,
  OverflowText,
} from './controls.js';
import {
  pageFor,
  executionDetailCovered,
  canCopyExecution,
  lineFacts,
  computeTaxBreakdown,
  isOrder,
  isWarehouse,
  warehouseLabel,
  type ExecutionRecord,
  type Capabilities,
  type Page,
} from './model.js';
function formatMoney(
  value: string | null | undefined,
  currency: string | undefined,
  locale: string,
) {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  const formatted = Number.isFinite(num)
    ? new Intl.NumberFormat(locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      }).format(num)
    : value;
  return currency ? `${formatted} ${currency}` : formatted;
}
interface Audit {
  id: string;
  operation: string;
  reason: string;
  createdAt: string;
  actor?: { name: string } | null;
}
interface Version {
  id: string;
  contentVersion: number;
  createdAt: string;
}
import { usePageFieldVisibility } from '#components/page-field-visibility';

export default function ExecutionDetail() {
  const { id: routeId, documentId } = useParams(),
    { t, i18n } = useTranslation(),
    location = useLocation(),
    navigate = useNavigate(),
    ownPath = useResolvedPath('.').pathname,
    // The parent detail stays mounted under the execution-document layer, and the
    // router exposes the child's `documentId` to both. Only the layer itself may
    // read it; the document behind it must keep showing its own record.
    documentRoute = /\/documents\/[^/]+$/u.test(ownPath),
    id = documentRoute ? documentId : routeId,
    config = pageFor(ownPath),
    documentRead = useExecutionCan('warehouse.documents', 'read'),
    canOpen = !!id && (!documentRoute || documentRead.can),
    // A full-page child covers this record. Keep existing UI state mounted,
    // but defer background detail, history and action reads until returning.
    covered = executionDetailCovered(location.pathname, ownPath),
    loadRecord = canOpen && !covered,
    record = useExecutionQuery<{ data: ExecutionRecord }>(
      `${config.api}/${id}`,
      {},
      loadRecord,
    ),
    caps = useExecutionQuery<{ data: Capabilities }>(
      `${config.api}/${id}/capabilities`,
      {},
      loadRecord,
    ),
    [linePage, setLinePage] = useState(1),
    [historyPage, setHistoryPage] = useState(1),
    [versionPage, setVersionPage] = useState(1),
    createDocument = useExecutionCan('warehouse.documents', 'create'),
    reportPage = useCan({
      resource: { type: 'page', id: 'production-shift-reports' },
      action: 'access',
    }),
    stockPage = useCan({
      resource: { type: 'page', id: 'warehouse-inventory' },
      action: 'access',
    }),
    issuePage = useCan({
      resource: { type: 'page', id: 'requisitions-requests' },
      action: 'access',
    }),
    issueRead = useExecutionCan('requisitions.requests', 'read'),
    assetPage = useCan({
      resource: { type: 'page', id: 'people-assets' },
      action: 'access',
    }),
    manageAssets = useCan({
      resource: { type: 'settings', id: 'assets' },
      action: 'manage',
    }),
    pageFields = usePageFieldVisibility(
      documentRoute
        ? `${config.page}-execution-document`
        : `${config.page}-detail`,
    ),
    showLine = (field: string) =>
      pageFields.visible('execution.document.line', field),
    priceVisible =
      pageFields.visible('execution.document.line', 'unitPrice') &&
      pageFields.visible('execution.document.line', 'amount'),
    history = useExecutionQuery<Page<Audit>>(
      `${config.api}/${id}/history`,
      { page: historyPage, pageSize: 20 },
      loadRecord,
    ),
    versions = useExecutionQuery<Page<Version>>(
      `${config.api}/${id}/versions`,
      { page: versionPage, pageSize: 20 },
      loadRecord,
    ),
    reserve = useExecutionCan('warehouse.inventory', 'reserve'),
    reverse = useExecutionCan('warehouse.documents', 'reverse'),
    row = record.data?.data,
    exhausted =
      !!row &&
      isOrder(config) &&
      row.lines.length > 0 &&
      row.lines.every((line) => lineFacts(line).remaining === '0'),
    reversed = caps.data?.data.alreadyReversed === true,
    terminal =
      record.error instanceof ApiClientError &&
      [401, 403, 404].includes(record.error.status);
  useReturnFocus(ownPath, `${config.page}-detail-refresh`);
  const link = (path: string) => ({ pathname: path, search: location.search }),
    workflow = useDocumentReview(
      executionDomain(config.kind),
      loadRecord && row?.status === 'pending' ? row.id : undefined,
    ),
    capability = (action: string) =>
      workflow.capability(action, caps.data?.data.actions[action]),
    enabled = (action: string) =>
      capability(action)?.visible &&
      (action !== 'copy' || canCopyExecution(config, row?.status)),
    primaryTransitions = [
      'submit',
      'start',
      'post',
      'approve',
      ...(config.kind === 'salesOrders' ? ['return'] : []),
      'reassign',
    ].filter(
      (action) =>
        enabled(action) &&
        (action !== 'reassign' || caps.data?.data.actions.reassign.enabled),
    ),
    primaryAction = primaryTransitions.find(
      (action) => capability(action)?.enabled,
    ),
    secondaryTransitions = [
      ...(config.kind === 'salesOrders' ? [] : ['return']),
      'withdraw',
      'revise',
      'copy',
    ].filter(enabled),
    reviewHint =
      row?.status !== 'pending' ||
      caps.error ||
      caps.isFetching ||
      primaryAction
        ? undefined
        : enabled('reassign') &&
            caps.data?.data.actions.reassign.reason ===
              'STOCK_REVIEWERS_STILL_AVAILABLE'
          ? 'reviewersAvailable'
          : enabled('approve') &&
              capability('approve')?.reason === 'STOCK_REVIEW_FORBIDDEN'
            ? 'reviewAssignedElsewhere'
            : undefined,
    enabledTransitions = primaryTransitions.filter(
      (action) => capability(action)?.enabled,
    ),
    blockedTransitions = primaryTransitions.filter(
      (action) => !capability(action)?.enabled,
    ),
    actionButton = (action: string) => (
      <Button
        key={action}
        variant={action === primaryAction ? 'default' : 'outline'}
        nativeButton={false}
        disabled={!capability(action)?.enabled || caps.isFetching}
        render={<Link to={link(`actions/${action}`)} />}
      >
        {t(ui(`actions.${action}`))}
      </Button>
    );
  const showQuantityColumn = showLine('quantity') || showLine('baseQuantity'),
    showOrderProgress =
      showLine('fulfilledQuantity') ||
      showLine('returnedQuantity') ||
      showLine('netExecuted'),
    showOrderRemainder =
      showLine('remainingQuantity') || showLine('closedQuantity'),
    showTransferDispatch =
      showLine('dispatchedQuantity') || showLine('transit'),
    showTransferReceive =
      showLine('receivedQuantity') || showLine('discrepancyQuantity'),
    detailLineFields = [
      'material',
      ...(config.kind === 'stockCounts'
        ? ['baselineQuantity', 'countedQuantity', 'reason'].filter(showLine)
        : showQuantityColumn
          ? ['quantity']
          : []),
      ...(isOrder(config)
        ? [
            ...(priceVisible ? ['unitPrice', 'amount'].filter(showLine) : []),
            ...(showOrderProgress ? ['fulfilledQuantity'] : []),
            ...(showOrderRemainder ? ['remainingQuantity'] : []),
          ]
        : []),
      ...(row?.kind === 'initial' && priceVisible
        ? ['openingUnitPrice', 'amount']
        : []),
      ...(config.kind === 'stockTransfers'
        ? [
            ...(showTransferDispatch ? ['dispatchedQuantity'] : []),
            ...(showTransferReceive ? ['receivedQuantity'] : []),
            ...(showLine('remainingQuantity') ? ['remainingQuantity'] : []),
          ]
        : []),
      ...(row?.kind && showLine('quality') ? ['quality'] : []),
    ];
  const settledTransfer =
    config.kind === 'stockTransfers' &&
    !!row &&
    !row.linesRestricted &&
    showLine('remainingQuantity') &&
    showLine('transit') &&
    row.lines.length > 0 &&
    row.lines.every((line) => {
      const facts = lineFacts(line);
      return facts.transferRemaining === '0' && facts.transit === '0';
    });
  const autoReport = !!caps.data?.data.linkedShift;
  return (
    <>
      <RouteChildPage>
        <PageContainer>
          <BackButton />
          {documentRoute && !documentRead.isPending && !documentRead.can ? (
            <EmptyState type='restricted' />
          ) : record.isPending ? (
            <Loading kind='detail' />
          ) : record.error && (!row || terminal) ? (
            <ErrorNotice
              error={record.error}
              retry={() => void record.refetch()}
            />
          ) : row ? (
            <>
              <PageHeader
                title={
                  row.kind
                    ? t(ui(`kinds.${row.kind}`))
                    : t(ui(`titles.${config.kind}`))
                }
                description={
                  <span className='font-mono text-xs'>{row.code}</span>
                }
                actions={
                  <>
                    <RefreshButton
                      busy={
                        record.isFetching ||
                        caps.isFetching ||
                        history.isFetching ||
                        versions.isFetching
                      }
                      onClick={() => {
                        void record.refetch();
                        void caps.refetch();
                        void history.refetch();
                        void versions.refetch();
                      }}
                    />
                    <Button
                      variant='outline'
                      size='sm'
                      onClick={() =>
                        printExecutionDocument({
                          docTitle: row.kind
                            ? t(ui(`kinds.${row.kind}`))
                            : t(ui(`titles.${config.kind}`)),
                          code: row.code,
                          statusLabel: t(ui(`states.${row.status}`)),
                          companyName: row.display.company?.name,
                          partnerLabel: isOrder(config)
                            ? t(
                                config.kind === 'purchaseOrders'
                                  ? 'enterprise.print.supplier'
                                  : 'enterprise.print.customer',
                              )
                            : undefined,
                          partnerName: row.display.partner?.name,
                          warehouseName: row.display.warehouse?.name,
                          occurredOn: row.occurredOn,
                          deliveryOn: row.deliveryOn ?? undefined,
                          currency: row.currency,
                          totalAmount: row.totalAmount ?? undefined,
                          notes: row.notes || undefined,
                          lines: row.lines.map((line, idx) => ({
                            lineNo: idx + 1,
                            skuCode: line.materialSnapshot.code,
                            skuName: line.materialSnapshot.name,
                            spec: line.materialSnapshot.specification,
                            unitName: line.materialSnapshot.unitName,
                            quantity: line.quantity,
                            unitPrice: line.unitPrice,
                            amount: line.amount,
                            notes: line.notes,
                          })),
                          labels: {
                            code: t('enterprise.print.code'),
                            status: t('enterprise.print.status'),
                            company: t('enterprise.print.company'),
                            warehouse: t('enterprise.print.warehouse'),
                            date: t('enterprise.print.date'),
                            deliveryDate: t('enterprise.print.deliveryDate'),
                            colNo: t('enterprise.print.colNo'),
                            colCode: t('enterprise.print.colCode'),
                            colName: t('enterprise.print.colName'),
                            colUnit: t('enterprise.print.colUnit'),
                            colQty: t('enterprise.print.colQty'),
                            colPrice: t('enterprise.print.colPrice'),
                            colAmount: t('enterprise.print.colAmount'),
                            colNotes: t('enterprise.print.colNotes'),
                            total: t('enterprise.print.total'),
                            notes: t('enterprise.print.notes'),
                            printedAt: t('enterprise.print.printedAt'),
                            signPrepared: t('enterprise.print.signPrepared'),
                            signApproved: t('enterprise.print.signApproved'),
                            signCounterparty: t(
                              'enterprise.print.signCounterparty',
                            ),
                            signDate: t('enterprise.print.signDate'),
                          },
                          locale: i18n.language,
                        })
                      }
                    >
                      <Printer className='size-4' />
                      {t('enterprise.print.printDoc')}
                    </Button>
                    {row.kind === 'purchaseReceipt' &&
                      assetPage.can &&
                      manageAssets.can &&
                      !reversed &&
                      row.status === 'posted' && (
                        <Button
                          variant='outline'
                          nativeButton={false}
                          render={
                            <Link
                              to={`/functions/assets?${new URLSearchParams({
                                subjectId: row.subjectId,
                                fromReceiptId: row.id,
                                name:
                                  row.lines[0]?.materialSnapshot.name ??
                                  row.code,
                                acquiredOn: row.occurredOn,
                                ...(row.totalAmount
                                  ? { cost: row.totalAmount }
                                  : {}),
                                notes: `${row.code}${row.notes ? ` · ${row.notes}` : ''}`,
                              }).toString()}`}
                            />
                          }
                        >
                          {t(ui('registerFixedAsset'))}
                        </Button>
                      )}
                    {enabled('update') &&
                      (isOrder(config) ||
                        caps.data?.data.actions.update.enabled) && (
                        <Button
                          variant='outline'
                          disabled={!caps.data?.data.actions.update.enabled}
                          nativeButton={false}
                          render={<Link to={link('edit')} />}
                        >
                          {t(ui('edit'))}
                        </Button>
                      )}
                    {enabledTransitions.map(actionButton)}
                    {(blockedTransitions.length > 0 ||
                      secondaryTransitions.length > 0 ||
                      enabled('closeRemainder') ||
                      enabled('cancel')) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant='outline'
                              size='icon'
                              aria-label={t(ui('rowActions'), {
                                name: row.code,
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
                          {blockedTransitions.map((action) => (
                            <DropdownMenuItem key={action} disabled>
                              {t(ui(`actions.${action}`))}
                            </DropdownMenuItem>
                          ))}
                          {secondaryTransitions.map((action) => (
                            <DropdownMenuItem
                              key={action}
                              disabled={!capability(action)?.enabled}
                              render={
                                <Link
                                  to={link(
                                    action === 'copy'
                                      ? 'copy'
                                      : `actions/${action}`,
                                  )}
                                />
                              }
                            >
                              {t(ui(`actions.${action}`))}
                            </DropdownMenuItem>
                          ))}
                          {enabled('closeRemainder') && (
                            <DropdownMenuItem
                              disabled={
                                !caps.data?.data.actions.closeRemainder.enabled
                              }
                              render={
                                <Link to={link('actions/closeRemainder')} />
                              }
                            >
                              {t(ui('closeRemainder'))}
                            </DropdownMenuItem>
                          )}
                          {enabled('cancel') && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant='destructive'
                                disabled={
                                  !caps.data?.data.actions.cancel.enabled
                                }
                                render={<Link to={link('actions/cancel')} />}
                              >
                                {t(ui('actions.cancel'))}
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </>
                }
              />
              {record.error && (
                <ErrorNotice
                  error={record.error}
                  retry={() => void record.refetch()}
                />
              )}
              {caps.error && (
                <ErrorNotice
                  error={caps.error}
                  retry={() => void caps.refetch()}
                />
              )}
              <div className='flex flex-wrap items-center gap-3'>
                <RecordStatus status={row.status} />
                {workflow.note}
                {reviewHint && (
                  <p className='text-sm text-muted-foreground'>
                    {t(ui(reviewHint))}
                  </p>
                )}
                {isWarehouse(config) &&
                  row.status === 'draft' &&
                  caps.data?.data.typeAllowed === false && (
                    <p className='text-sm text-muted-foreground'>
                      {t(ui('stockTypeDenied'))}
                    </p>
                  )}
                {caps.data?.data.linkedShift && row.status === 'draft' && (
                  <p className='text-sm text-muted-foreground'>
                    {t(ui('autoShift'))}
                  </p>
                )}
                {row.status === 'posted' && (
                  <p className='text-sm text-muted-foreground'>
                    {t(ui('postedHint'))}
                  </p>
                )}
              </div>
              {config.kind === 'stockCounts' &&
                ['counting', 'pending'].includes(row.status) && (
                  <Alert>
                    <AlertDescription>{t(ui('freezeHint'))}</AlertDescription>
                  </Alert>
                )}
              <Card>
                <CardHeader>
                  <CardTitle>{t(ui('details'))}</CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className='grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3'>
                    {[
                      ['company', row.display.company?.name],
                      [
                        'warehouse',
                        isOrder(config)
                          ? row.display.warehouse?.name
                          : warehouseLabel(row.display.warehouse),
                      ],
                      ...(config.kind === 'stockTransfers'
                        ? [
                            [
                              'destinationWarehouse',
                              warehouseLabel(row.display.destinationWarehouse),
                            ],
                          ]
                        : []),
                      ...(isOrder(config)
                        ? [
                            [
                              config.kind === 'purchaseOrders'
                                ? 'supplier'
                                : 'customer',
                              row.display.partner?.name,
                            ],
                            ['currency', row.currency],
                            ...(config.kind === 'purchaseOrders' &&
                            row.taxRate !== null &&
                            row.taxRate !== undefined &&
                            row.taxRate !== ''
                              ? [['taxRate', `${row.taxRate}%`]]
                              : []),
                            ['deliveryOn', row.deliveryOn],
                            ['deliveryTerms', row.deliveryTerms],
                            [
                              'sourceChannel',
                              t(
                                ui(
                                  `sourceChannel_${row.sourceChannel ?? 'manual'}`,
                                ),
                              ),
                            ],
                          ]
                        : []),
                      ['occurredOn', row.occurredOn],
                      ...(row.baselineAt
                        ? [
                            [
                              'baselineAt',
                              new Date(row.baselineAt).toLocaleString(
                                i18n.language,
                              ),
                            ],
                          ]
                        : []),
                      ...(row.display.issueRequest
                        ? [
                            [
                              'issueRequest',
                              issuePage.can && issueRead.can ? (
                                <Link
                                  key='issue-req-link'
                                  className='font-medium text-primary underline-offset-4 hover:underline'
                                  to={`/functions/requisitions/requests/${row.display.issueRequest.id}?subjectId=${encodeURIComponent(row.subjectId)}`}
                                >
                                  {row.display.issueRequest.code}
                                </Link>
                              ) : (
                                <IssueNumber
                                  key='issue-number'
                                  code={row.display.issueRequest.code}
                                />
                              ),
                            ] as [string, import('react').ReactNode],
                            ...(row.display.recipient?.name
                              ? [
                                  ['recipient', row.display.recipient.name] as [
                                    string,
                                    string,
                                  ],
                                ]
                              : []),
                          ]
                        : []),
                      ['reason', row.reason],
                      ...(!autoReport ||
                      (row.notes && !row.notes.startsWith('来源班报：'))
                        ? [['notes', row.notes]]
                        : []),
                      ...(row.initializationReference
                        ? [
                            [
                              'initializationReference',
                              row.initializationReference,
                            ],
                          ]
                        : []),
                      ...(row.lossEvidence
                        ? [['lossEvidence', row.lossEvidence]]
                        : []),
                      ...(row.inspectionEvidence
                        ? [['inspectionEvidence', row.inspectionEvidence]]
                        : []),
                      ...(row.evidence ? [['evidence', row.evidence]] : []),
                      ...(row.productionEvidence
                        ? [
                            ...(row.productionEvidence.reference &&
                            (!/^[a-f0-9-]{36}$/iu.test(
                              row.productionEvidence.reference.trim(),
                            ) ||
                              (row.productionEvidence.shiftReportId &&
                                reportPage.can))
                              ? [
                                  [
                                    'productionReference',
                                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
                                      row.productionEvidence.reference.trim(),
                                    ) ? (
                                      <Link
                                        key='prod-ref-link'
                                        className='font-medium text-primary underline-offset-4 hover:underline'
                                        to={`/functions/production/shift-reports?subjectId=${encodeURIComponent(row.subjectId)}&reportDate=${encodeURIComponent(row.occurredOn)}`}
                                      >
                                        {t(ui('viewShiftReports'))}
                                      </Link>
                                    ) : (
                                      row.productionEvidence.reference
                                    ),
                                  ] as [string, import('react').ReactNode],
                                ]
                              : []),
                            ...(!autoReport ||
                            !pageFields.visible('execution.document', 'reason')
                              ? [
                                  [
                                    'productionTitle',
                                    row.productionEvidence.title
                                      ?.replace(
                                        /\bday\b/gu,
                                        t('production.shiftDay'),
                                      )
                                      .replace(
                                        /\bnight\b/gu,
                                        t('production.shiftNight'),
                                      ),
                                  ],
                                ]
                              : []),
                            ...(!autoReport
                              ? [
                                  [
                                    'productionDescription',
                                    row.productionEvidence.description
                                      ?.replace(
                                        /\bday\b/gu,
                                        t('production.shiftDay'),
                                      )
                                      .replace(
                                        /\bnight\b/gu,
                                        t('production.shiftNight'),
                                      ),
                                  ],
                                ]
                              : []),
                          ]
                        : []),
                    ]
                      .filter(
                        ([label]) =>
                          !label ||
                          pageFields.visible(
                            'execution.document',
                            String(label),
                          ),
                      )
                      .map(([label, value]) => (
                        <div
                          key={String(label)}
                          className='grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2'
                        >
                          <dt className='text-sm text-muted-foreground'>
                            {t(ui(String(label)))}
                          </dt>
                          <dd className='whitespace-pre-wrap break-words text-sm'>
                            {value || '—'}
                          </dd>
                        </div>
                      ))}
                  </dl>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle className='flex flex-wrap items-baseline justify-between gap-4'>
                    <span>{t(ui('lines'))}</span>
                    {isOrder(config) && row.totalAmount ? (
                      <span className='flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm font-normal text-muted-foreground tabular-nums'>
                        {(() => {
                          const taxInfo =
                            config.kind === 'purchaseOrders' && priceVisible
                              ? computeTaxBreakdown(
                                  row.totalAmount,
                                  row.taxRate,
                                )
                              : null;
                          if (!taxInfo) {
                            return (
                              <span>
                                {t(ui('totalAmount'))}:{' '}
                                {formatMoney(
                                  row.totalAmount,
                                  row.currency,
                                  i18n.language,
                                )}
                              </span>
                            );
                          }
                          return (
                            <>
                              <span>
                                {t(ui('taxRate'))}: {taxInfo.rate}%
                              </span>
                              <span>
                                {t(ui('taxExclusiveAmount'))}:{' '}
                                {formatMoney(
                                  String(taxInfo.net),
                                  row.currency,
                                  i18n.language,
                                )}
                              </span>
                              <span>
                                {t(ui('taxAmount'))}:{' '}
                                {formatMoney(
                                  String(taxInfo.tax),
                                  row.currency,
                                  i18n.language,
                                )}
                              </span>
                              <span className='font-medium text-foreground'>
                                {t(ui('taxInclusiveTotal'))}:{' '}
                                {formatMoney(
                                  row.totalAmount,
                                  row.currency,
                                  i18n.language,
                                )}
                              </span>
                            </>
                          );
                        })()}
                      </span>
                    ) : row.kind === 'initial' && priceVisible ? (
                      (() => {
                        const openingTotal = row.lines.reduce((acc, line) => {
                          const qty = Number(line.quantity ?? '');
                          const price = Number(line.unitPrice ?? '');
                          if (
                            !line.unitPrice ||
                            !Number.isFinite(qty) ||
                            !Number.isFinite(price) ||
                            qty <= 0 ||
                            price < 0
                          )
                            return acc;
                          return acc + Math.round(qty * price * 100);
                        }, 0);
                        if (openingTotal <= 0) return null;
                        return (
                          <span className='text-sm font-normal text-muted-foreground tabular-nums'>
                            {t(ui('openingTotal'))}:{' '}
                            {formatMoney(
                              String(openingTotal / 100),
                              'CNY',
                              i18n.language,
                            )}
                          </span>
                        );
                      })()
                    ) : null}
                  </CardTitle>
                </CardHeader>
                <CardContent className='grid min-w-0 gap-4'>
                  {row.linesRestricted ? (
                    <EmptyState type='restricted' />
                  ) : !row.lines.length ? (
                    <EmptyState
                      type={
                        config.kind === 'stockCounts' ? 'noCount' : 'noLines'
                      }
                    />
                  ) : (
                    <div className='overflow-x-auto rounded-lg border'>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            {detailLineFields.map((field) => (
                              <TableHead
                                key={field}
                                className={
                                  [
                                    'quantity',
                                    'unitPrice',
                                    'openingUnitPrice',
                                    'amount',
                                    'baselineQuantity',
                                    'countedQuantity',
                                    'fulfilledQuantity',
                                    'remainingQuantity',
                                    'dispatchedQuantity',
                                    'receivedQuantity',
                                  ].includes(field)
                                    ? 'whitespace-nowrap text-right'
                                    : 'whitespace-nowrap'
                                }
                              >
                                {t(ui(field))}
                              </TableHead>
                            ))}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {row.lines
                            .slice((linePage - 1) * 50, linePage * 50)
                            .map((line) => {
                              const facts = lineFacts(line),
                                baseUnit =
                                  line.materialSnapshot.baseUnitName ?? '';
                              return (
                                <TableRow key={line.id}>
                                  <TableCell className='max-w-xs'>
                                    <p className='font-medium'>
                                      {line.materialSnapshot.name ?? '—'}
                                    </p>
                                    <p className='mt-1 text-xs text-muted-foreground'>
                                      {[
                                        line.materialSnapshot.code,
                                        ...Object.values(
                                          line.materialSnapshot
                                            .attributeValues ?? {},
                                        ),
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                    {line.sourceSnapshot && (
                                      <Link
                                        className='mt-1 block text-xs text-primary underline-offset-4 hover:underline'
                                        to={link(
                                          `related/${line.sourceSnapshot.id}`,
                                        )}
                                      >
                                        {line.sourceSnapshot.code}
                                      </Link>
                                    )}
                                  </TableCell>
                                  {config.kind === 'stockCounts' ? (
                                    <>
                                      {showLine('baselineQuantity') && (
                                        <TableCell
                                          data-figure='value'
                                          className='whitespace-nowrap text-right tabular-nums'
                                        >
                                          {formatStockQuantity(
                                            line.baselineQuantity ?? '0',
                                            i18n.language,
                                          )}{' '}
                                          {baseUnit}
                                        </TableCell>
                                      )}
                                      {showLine('countedQuantity') && (
                                        <TableCell
                                          data-figure='key'
                                          className='whitespace-nowrap text-right tabular-nums'
                                        >
                                          {line.actualQuantity === null ||
                                          line.actualQuantity === undefined
                                            ? '—'
                                            : `${formatStockQuantity(
                                                line.actualQuantity,
                                                i18n.language,
                                              )} ${baseUnit}`}
                                        </TableCell>
                                      )}
                                      {showLine('reason') && (
                                        <TableCell>
                                          <OverflowText
                                            text={line.reason ?? '—'}
                                            className='block max-w-xs truncate'
                                          />
                                        </TableCell>
                                      )}
                                    </>
                                  ) : (
                                    showQuantityColumn && (
                                      <TableCell
                                        data-figure='key'
                                        className='whitespace-nowrap text-right tabular-nums'
                                      >
                                        {showLine('quantity') && (
                                          <div>
                                            {formatStockQuantity(
                                              line.quantity,
                                              i18n.language,
                                            )}{' '}
                                            {line.materialSnapshot.unitName}
                                          </div>
                                        )}
                                        {showLine('baseQuantity') &&
                                          (!showLine('quantity') ||
                                            line.unitId !== line.baseUnitId ||
                                            line.quantity !==
                                              line.baseQuantity) && (
                                            <div className='text-xs text-muted-foreground'>
                                              {formatStockQuantity(
                                                line.baseQuantity,
                                                i18n.language,
                                              )}{' '}
                                              {baseUnit}
                                            </div>
                                          )}
                                      </TableCell>
                                    )
                                  )}
                                  {isOrder(config) &&
                                    priceVisible &&
                                    showLine('unitPrice') && (
                                      <TableCell
                                        data-figure='value'
                                        className='whitespace-nowrap text-right tabular-nums'
                                      >
                                        {formatMoney(
                                          line.unitPrice,
                                          row.currency,
                                          i18n.language,
                                        )}
                                      </TableCell>
                                    )}
                                  {isOrder(config) &&
                                    priceVisible &&
                                    showLine('amount') && (
                                      <TableCell
                                        data-figure='key'
                                        className='whitespace-nowrap text-right tabular-nums'
                                      >
                                        {formatMoney(
                                          line.amount,
                                          row.currency,
                                          i18n.language,
                                        )}
                                      </TableCell>
                                    )}
                                  {isOrder(config) && showOrderProgress && (
                                    <TableCell
                                      data-figure='value'
                                      className='whitespace-nowrap text-right tabular-nums'
                                    >
                                      <div>
                                        {line.fulfilledQuantity === undefined
                                          ? '—'
                                          : `${formatStockQuantity(line.fulfilledQuantity, i18n.language)} ${baseUnit}`}
                                      </div>
                                      {((showLine('returnedQuantity') &&
                                        line.returnedQuantity &&
                                        line.returnedQuantity !== '0') ||
                                        (showLine('netExecuted') &&
                                          facts.net !== undefined &&
                                          facts.net !==
                                            line.fulfilledQuantity)) && (
                                        <div className='text-xs text-muted-foreground'>
                                          {showLine('returnedQuantity') &&
                                          line.returnedQuantity &&
                                          line.returnedQuantity !== '0'
                                            ? `${t(ui('returnedQuantity'))} ${formatStockQuantity(line.returnedQuantity, i18n.language)}`
                                            : ''}
                                          {showLine('returnedQuantity') &&
                                          line.returnedQuantity &&
                                          line.returnedQuantity !== '0' &&
                                          showLine('netExecuted') &&
                                          facts.net !== undefined
                                            ? ' · '
                                            : ''}
                                          {showLine('netExecuted') &&
                                          facts.net !== undefined &&
                                          facts.net !== line.fulfilledQuantity
                                            ? `${t(ui('netExecuted'))} ${formatStockQuantity(facts.net, i18n.language)}`
                                            : ''}
                                        </div>
                                      )}
                                    </TableCell>
                                  )}
                                  {isOrder(config) && showOrderRemainder && (
                                    <TableCell
                                      data-figure='key'
                                      className='whitespace-nowrap text-right tabular-nums'
                                    >
                                      <div>
                                        {facts.remaining === undefined
                                          ? '—'
                                          : `${formatStockQuantity(facts.remaining, i18n.language)} ${baseUnit}`}
                                      </div>
                                      {showLine('closedQuantity') &&
                                        line.closedQuantity &&
                                        line.closedQuantity !== '0' && (
                                          <div className='text-xs text-muted-foreground'>
                                            {t(ui('closedQuantity'))}{' '}
                                            {formatStockQuantity(
                                              line.closedQuantity,
                                              i18n.language,
                                            )}
                                          </div>
                                        )}
                                    </TableCell>
                                  )}
                                  {config.kind === 'stockTransfers' &&
                                    showTransferDispatch && (
                                      <TableCell
                                        data-figure='value'
                                        className='whitespace-nowrap text-right tabular-nums'
                                      >
                                        <div>
                                          {line.dispatchedQuantity === undefined
                                            ? '—'
                                            : `${formatStockQuantity(line.dispatchedQuantity, i18n.language)} ${baseUnit}`}
                                        </div>
                                        {showLine('transit') &&
                                          facts.transit !== undefined &&
                                          facts.transit !== '0' && (
                                            <div className='text-xs text-muted-foreground'>
                                              {t(ui('transit'))}{' '}
                                              {formatStockQuantity(
                                                facts.transit,
                                                i18n.language,
                                              )}
                                            </div>
                                          )}
                                      </TableCell>
                                    )}
                                  {config.kind === 'stockTransfers' &&
                                    showTransferReceive && (
                                      <TableCell
                                        data-figure='value'
                                        className='whitespace-nowrap text-right tabular-nums'
                                      >
                                        <div>
                                          {line.receivedQuantity === undefined
                                            ? '—'
                                            : `${formatStockQuantity(line.receivedQuantity, i18n.language)} ${baseUnit}`}
                                        </div>
                                        {showLine('discrepancyQuantity') &&
                                          line.discrepancyQuantity &&
                                          line.discrepancyQuantity !== '0' && (
                                            <div className='text-xs text-muted-foreground'>
                                              {t(ui('discrepancyQuantity'))}{' '}
                                              {formatStockQuantity(
                                                line.discrepancyQuantity,
                                                i18n.language,
                                              )}
                                            </div>
                                          )}
                                      </TableCell>
                                    )}
                                  {config.kind === 'stockTransfers' &&
                                    showLine('remainingQuantity') && (
                                      <TableCell
                                        data-figure='key'
                                        className='whitespace-nowrap text-right tabular-nums'
                                      >
                                        {facts.transferRemaining === undefined
                                          ? '—'
                                          : `${formatStockQuantity(facts.transferRemaining, i18n.language)} ${baseUnit}`}
                                      </TableCell>
                                    )}
                                  {row.kind === 'initial' && priceVisible && (
                                    <>
                                      <TableCell
                                        data-figure='value'
                                        className='whitespace-nowrap text-right tabular-nums'
                                      >
                                        {formatMoney(
                                          line.unitPrice,
                                          'CNY',
                                          i18n.language,
                                        )}
                                      </TableCell>
                                      <TableCell
                                        data-figure='key'
                                        className='whitespace-nowrap text-right tabular-nums'
                                      >
                                        {(() => {
                                          const qty = Number(
                                            line.quantity ?? '',
                                          );
                                          const price = Number(
                                            line.unitPrice ?? '',
                                          );
                                          if (
                                            !line.unitPrice ||
                                            !Number.isFinite(qty) ||
                                            !Number.isFinite(price) ||
                                            qty <= 0 ||
                                            price < 0
                                          )
                                            return '—';
                                          return formatMoney(
                                            String(
                                              Math.round(qty * price * 100) /
                                                100,
                                            ),
                                            'CNY',
                                            i18n.language,
                                          );
                                        })()}
                                      </TableCell>
                                    </>
                                  )}
                                  {row.kind && showLine('quality') && (
                                    <TableCell className='whitespace-nowrap'>
                                      {t(
                                        ui(
                                          `qualities.${line.quality ?? 'qualified'}`,
                                        ),
                                      )}
                                    </TableCell>
                                  )}
                                </TableRow>
                              );
                            })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                  {row.lines.length > 50 && (
                    <Pagination
                      page={linePage}
                      pageSize={50}
                      total={row.lines.length}
                      onPage={setLinePage}
                    />
                  )}
                  {config.kind === 'purchaseOrders' && (
                    <p className='text-sm text-muted-foreground'>
                      {t(ui('demandSource'))}
                      {': '}
                      {row.demandMode === 'temporary'
                        ? `${t(ui('demandTemporary'))}${row.temporaryReason ? ` · ${row.temporaryReason}` : ''}`
                        : row.demandMode === 'request'
                          ? t(ui('demandFromRequest'))
                          : t(ui('demandUnset'))}
                    </p>
                  )}
                  {row.demand && (
                    <section className='grid gap-3'>
                      <h3 className='text-sm font-medium'>
                        {t(ui('demandSource'))}
                      </h3>
                      {row.demand.mode === 'temporary' ? (
                        <p className='text-sm'>
                          {t(ui('demandTemporary'))}
                          {row.demand.temporaryReason
                            ? ` · ${row.demand.temporaryReason}`
                            : ''}
                        </p>
                      ) : row.demand.items.length ? (
                        row.demand.items.map((item) => (
                          <div
                            key={`${item.requestId}:${item.requestLineId}`}
                            className='flex flex-wrap justify-between gap-2 rounded-lg border p-3 text-sm'
                          >
                            <span>
                              <Link
                                to={`/functions/procurement/requests/${item.requestId}`}
                                className='text-primary underline-offset-4 hover:underline'
                              >
                                {item.requestCode ?? item.requestId}
                              </Link>
                              {item.materialName
                                ? ` · ${item.materialName}`
                                : ''}
                            </span>
                            <span className='tabular-nums'>
                              {t(ui('demandReceivedOnDocument'), {
                                received: formatStockQuantity(
                                  item.receivedBaseQuantity,
                                  i18n.language,
                                ),
                                allocated: formatStockQuantity(
                                  item.allocatedBaseQuantity,
                                  i18n.language,
                                ),
                              })}
                            </span>
                          </div>
                        ))
                      ) : (
                        <p className='text-sm text-muted-foreground'>
                          {t(ui('demandNoSource'))}
                        </p>
                      )}
                    </section>
                  )}
                  {row.allocations && (
                    <section className='grid gap-3'>
                      <h3 className='text-sm font-medium'>
                        {t(ui('allocations'))}
                      </h3>
                      {row.allocations.restricted ? (
                        <EmptyState type='restricted' />
                      ) : (
                        row.allocations.items
                          .filter((item) => item.status === 'active')
                          .map((item) => (
                            <div
                              key={item.id}
                              className='flex flex-wrap justify-between gap-2 rounded-lg border p-3 text-sm'
                            >
                              <Link
                                to={link(`related/${item.id}`)}
                                className='text-primary underline-offset-4 hover:underline'
                              >
                                {item.source.code} ·{' '}
                                {item.source.materialSnapshot.name}
                              </Link>
                              <span className='tabular-nums'>
                                {formatStockQuantity(
                                  item.baseQuantity,
                                  i18n.language,
                                )}{' '}
                                {item.source.materialSnapshot.baseUnitName}
                              </span>
                            </div>
                          ))
                      )}
                    </section>
                  )}
                  {config.kind === 'salesOrders' &&
                    row.status === 'approved' &&
                    reserve.can && (
                      <div>
                        <Button
                          variant='outline'
                          nativeButton={false}
                          disabled={exhausted}
                          render={<Link to={link('reserve')} />}
                        >
                          {t(ui('reserve'))}
                        </Button>
                      </div>
                    )}
                  {config.kind === 'stockTransfers' &&
                    row.status === 'approved' && (
                      <div className='flex flex-wrap gap-2'>
                        {['dispatch', 'receive', 'discrepancy'].some(
                          (action) =>
                            capability(action)?.reason ===
                            'TRANSFER_APPROVAL_MISSING',
                        ) ? (
                          <Alert>
                            <AlertDescription>
                              {t(ui('transferApprovalMissing'))}
                            </AlertDescription>
                          </Alert>
                        ) : settledTransfer ? (
                          <p className='text-sm font-medium'>
                            {t(ui('transferSettled'))}
                          </p>
                        ) : (
                          ['dispatch', 'receive', 'discrepancy']
                            .filter(enabled)
                            .map((action) => (
                              <Button
                                key={action}
                                variant='outline'
                                disabled={!capability(action)?.enabled}
                                nativeButton={false}
                                render={<Link to={link(`${action}/new`)} />}
                              >
                                <Plus />
                                {t(ui(`actions.${action}`))}
                              </Button>
                            ))
                        )}
                      </div>
                    )}
                  {isOrder(config) &&
                    row.status === 'approved' &&
                    createDocument.can && (
                      <div>
                        <Button
                          variant='outline'
                          disabled={exhausted}
                          nativeButton={false}
                          render={
                            <Link
                              to={link(
                                config.kind === 'purchaseOrders'
                                  ? 'receipts/new'
                                  : 'shipments/new',
                              )}
                            />
                          }
                        >
                          <Plus />
                          {t(
                            ui(
                              `kinds.${config.kind === 'purchaseOrders' ? 'purchaseReceipt' : 'salesShipment'}`,
                            ),
                          )}
                        </Button>
                      </div>
                    )}
                  {row.status === 'posted' &&
                    createDocument.can &&
                    ['purchaseReceipt', 'salesShipment', 'issue'].includes(
                      row.kind ?? '',
                    ) && (
                      <div>
                        <Button
                          variant='outline'
                          disabled={reversed}
                          nativeButton={false}
                          render={<Link to={link('returns/new')} />}
                        >
                          {t(ui('createReturn'))}
                        </Button>
                      </div>
                    )}
                  {row.status === 'posted' &&
                    row.kind &&
                    row.kind !== 'reversal' &&
                    createDocument.can &&
                    reverse.can && (
                      <div>
                        <Button
                          variant='outline'
                          disabled={reversed}
                          nativeButton={false}
                          render={<Link to={link('reversal/new')} />}
                        >
                          {t(ui('actions.reverse'))}
                        </Button>
                      </div>
                    )}
                </CardContent>
              </Card>
              {(!isWarehouse(config) || row.status === 'posted') && (
                <RelatedDocuments row={row} config={config} />
              )}
              {isWarehouse(config) &&
                stockPage.can &&
                row.warehouseId &&
                pageFields.visible('execution.document', 'warehouse') && (
                  <Link
                    className='w-fit text-sm font-medium text-primary underline-offset-4 hover:underline'
                    to={
                      '/functions/warehouse/inventory?' +
                      new URLSearchParams({
                        subjectId: row.subjectId,
                        warehouseId: row.warehouseId,
                      }).toString()
                    }
                  >
                    {t(ui('stockLookup'))}
                  </Link>
                )}
              <FrozenReviewContext context={row.review} />
              <div
                className={
                  isWarehouse(config) &&
                  !caps.data?.data.requiresReview &&
                  !versions.data?.data.length
                    ? 'grid gap-4'
                    : 'grid items-start gap-6 lg:grid-cols-2'
                }
              >
                <Card>
                  <CardHeader>
                    <CardTitle className='flex items-center gap-2'>
                      <History className='size-4' />
                      {t(ui('history'))}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {history.isPending ? (
                      <Loading />
                    ) : history.error ? (
                      <ErrorNotice
                        error={history.error}
                        retry={() => void history.refetch()}
                      />
                    ) : history.data?.data.length ? (
                      <ol className='space-y-5'>
                        {history.data.data.map((item) => (
                          <li
                            key={item.id}
                            className='border-b pb-4 last:border-b-0 last:pb-0'
                          >
                            <p className='text-sm font-medium'>
                              {t(ui(`actions.${item.operation}`), {
                                defaultValue: t(
                                  ui(
                                    item.operation === 'create'
                                      ? 'saved'
                                      : 'edit',
                                  ),
                                ),
                              })}{' '}
                              · {item.actor?.name ?? '—'}
                            </p>
                            <p className='mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground'>
                              {item.reason || '—'}
                            </p>
                            <time className='mt-1 block text-xs text-muted-foreground'>
                              {new Date(item.createdAt).toLocaleString(
                                i18n.language,
                              )}
                            </time>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <EmptyState type='noHistory' />
                    )}
                    {!!history.data?.meta.total && (
                      <Pagination
                        page={historyPage}
                        pageSize={20}
                        total={history.data.meta.total}
                        onPage={setHistoryPage}
                        busy={history.isFetching}
                      />
                    )}
                  </CardContent>
                </Card>
                {(!isWarehouse(config) ||
                  caps.data?.data.requiresReview ||
                  versions.isError ||
                  !!versions.data?.data.length) && (
                  <Card>
                    <CardHeader>
                      <CardTitle className='flex items-center gap-2'>
                        <FileCheck2 className='size-4' />
                        {t(ui('versions'))}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {versions.isPending ? (
                        <Loading />
                      ) : versions.error ? (
                        <ErrorNotice
                          error={versions.error}
                          retry={() => void versions.refetch()}
                        />
                      ) : versions.data?.data.length ? (
                        <ul className='space-y-3'>
                          {versions.data.data.map((version) => (
                            <li key={version.id}>
                              <Link
                                className='text-sm text-primary underline-offset-4 hover:underline'
                                to={link(`versions/${version.id}`)}
                              >
                                {t(ui('versionNumber'), {
                                  version: version.contentVersion,
                                })}
                              </Link>
                              <p className='text-xs text-muted-foreground'>
                                {new Date(version.createdAt).toLocaleString(
                                  i18n.language,
                                )}
                              </p>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <EmptyState type='noVersions' />
                      )}
                      {!!versions.data?.meta.total && (
                        <Pagination
                          page={versionPage}
                          pageSize={20}
                          total={versions.data.meta.total}
                          onPage={setVersionPage}
                          busy={versions.isFetching}
                        />
                      )}
                    </CardContent>
                  </Card>
                )}
              </div>
              {(!isWarehouse(config) ||
                caps.data?.data.requiresReview ||
                !!versions.data?.data.length) && (
                <ApprovalTimeline
                  domain={executionDomain(config.kind)}
                  entityId={row.id}
                />
              )}
              <DocumentComments
                entityType={config.kind}
                entityId={row.id}
                subjectId={row.subjectId}
              />
              <MobileApprovalBar
                visible={
                  row.status === 'pending' &&
                  Boolean(
                    capability('approve')?.enabled ||
                    capability('return')?.enabled,
                  )
                }
                onApprove={
                  capability('approve')?.enabled
                    ? () => void navigate(link('actions/approve'))
                    : undefined
                }
                onReject={
                  capability('return')?.enabled
                    ? () => void navigate(link('actions/return'))
                    : undefined
                }
              />
            </>
          ) : null}
        </PageContainer>
      </RouteChildPage>
      {canOpen && <Outlet />}
    </>
  );
}

function RelatedDocuments({
  row,
  config,
}: {
  row: ExecutionRecord;
  config: import('./model.js').ExecutionPage;
}) {
  const { t } = useTranslation(),
    location = useLocation(),
    read = useExecutionCan('warehouse.documents', 'read'),
    [page, setPage] = useState(1),
    field =
      config.kind === 'purchaseOrders'
        ? 'purchaseOrderId'
        : config.kind === 'salesOrders'
          ? 'salesOrderId'
          : config.kind === 'stockTransfers'
            ? 'transferId'
            : config.kind === 'stockCounts'
              ? 'countId'
              : 'originalDocumentId',
    result = useExecutionQuery<Page<ExecutionRecord>>(
      'warehouse/documents',
      {
        subjectId: row.subjectId,
        [field]: row.id,
        page,
        pageSize: 10,
        projection: 'links',
      },
      read.can,
    );
  if (!read.can) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t(ui('executionDocuments'))}</CardTitle>
      </CardHeader>
      <CardContent className='grid gap-4'>
        {result.error ? (
          <ErrorNotice
            error={result.error}
            retry={() => void result.refetch()}
          />
        ) : result.isPending ? (
          <Loading />
        ) : !result.data?.data.length ? (
          <p className='text-sm text-muted-foreground'>
            {t(ui('noExecutionDocuments'))}
          </p>
        ) : (
          <ul className='grid gap-3'>
            {result.data.data.map((document) => (
              <li
                key={document.id}
                className='flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm'
              >
                <Link
                  className='text-primary underline-offset-4 hover:underline'
                  to={{
                    pathname: `documents/${document.id}`,
                    search: location.search,
                  }}
                >
                  {document.code} · {t(ui(`kinds.${document.kind}`))}
                </Link>
                <RecordStatus status={document.status} />
              </li>
            ))}
          </ul>
        )}
        {!!result.data?.meta.total && (
          <Pagination
            page={page}
            pageSize={10}
            total={result.data.meta.total}
            onPage={setPage}
            busy={result.isFetching}
          />
        )}
      </CardContent>
    </Card>
  );
}
