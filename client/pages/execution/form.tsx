import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import { IssueNumber } from '../requisitions/requests/issue-number.js';
import { IssueSourceOption } from './issue-source-option.js';
import { useRef, useState, type FormEvent } from 'react';
import {
  useLocation,
  useNavigate,
  useParams,
  useResolvedPath,
} from 'react-router';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useQueryClient } from '@tanstack/react-query';
import { salesQuote, linkedSale, quoteAmount } from './sales-entry.js';
import { useMarket } from './use-market.js';
import { randomUuid } from '#lib/random-id';
import { revealFormError } from '#lib/form-feedback';
import { useDraftAutoSave } from '#hooks/use-draft-autosave';
import { useHotkeys } from '#hooks/use-hotkeys';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { BackButton } from '#components/back-button';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { RouteChildPage } from '#components/route-child-page';
import { DatePicker } from '#components/date-picker';
import { CompanyIdentity } from '#components/company-scope';
import { Button } from '#components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '#components/ui/card';
import { Field, FieldLabel, FieldError } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { Alert, AlertDescription } from '#components/ui/alert';
import { RadioGroup, RadioGroupItem } from '#components/ui/radio-group';
import { Label } from '#components/ui/label';
import { Spinner } from '#components/ui/spinner';
import {
  useExecutionQuery,
  useExecutionCan,
  useExecutionError,
  useExecutionRefresh,
  useRequestKey,
  useLeaveGuard,
  useDiscard,
  ui,
} from './hooks.js';
import { useCurrentCompany } from '../../company/use-company-scope.js';
import {
  Loading,
  ErrorNotice,
  ReferencePicker,
  StaticSelect,
  EmptyState,
  Pagination,
} from './controls.js';
import { selectedPurchaseItems } from './purchase-entry.js';
import { LineEditor } from './line-editor.js';
import { compareDraft, applyDraftMerge } from './merge.js';
import {
  pageFor,
  canCopyExecution,
  sourceIsExhausted,
  executionPages,
  isOrder,
  isWarehouse,
  blankDraft,
  recordDraft,
  copiedLines,
  unchangedCopyQuantity,
  requestContent,
  validateDraft,
  countSubmissionErrors,
  same,
  exactSourceQuantity,
  buildSourceInputLine,
  formatSourceReason,
  sourcePrimaryParty,
  inboundKinds,
  canStartDocument,
  outboundKinds,
  sourceField,
  type Draft,
  type ExecutionPage,
  type ExecutionRecord,
  type Choice,
  type Source,
  type Capabilities,
  type Page,
  type DocumentKind,
  type InputLine,
} from './model.js';

interface RequestAllocationOption {
  id: string;
  requestId: string;
  requestVersionId: string;
  code: string;
  neededOn?: string | null;
  suggestedSupplierId?: string | null;
  skuId?: string;
  baseUnitId?: string;
  unitId?: string;
  unitRuleId?: string | null;
  numeratorSnapshot?: string | null;
  denominatorSnapshot?: string | null;
  material?: {
    code?: string;
    name?: string;
    unitName?: string;
    baseUnitName?: string;
  } | null;
  baseQuantity: string;
  allocatedQuantity: string;
  remainingQuantity: string;
}

const warehouseMemoryKey = (
  subjectId: string,
  pageKind: string,
  docKind: string,
) => `erp:lastWarehouse:${subjectId}:${pageKind}:${docKind}`;

function readRememberedWarehouse(
  subjectId: string,
  pageKind: string,
  docKind: string,
): string {
  if (typeof window === 'undefined' || !subjectId) return '';
  try {
    return (
      window.localStorage.getItem(
        warehouseMemoryKey(subjectId, pageKind, docKind),
      ) ?? ''
    );
  } catch {
    return '';
  }
}

function saveRememberedWarehouse(
  subjectId: string,
  pageKind: string,
  docKind: string,
  warehouseId: string,
): void {
  if (typeof window === 'undefined' || !subjectId || !warehouseId) return;
  try {
    window.localStorage.setItem(
      warehouseMemoryKey(subjectId, pageKind, docKind),
      warehouseId,
    );
  } catch {
    // ignore storage quota errors
  }
}

function sumDecimalStrings(a: string, b: string): string {
  const numA = Number(a);
  const numB = Number(b);
  if (!Number.isFinite(numA) || !Number.isFinite(numB)) return a;
  return String(Math.round((numA + numB) * 1_000_000) / 1_000_000);
}

function salesMarketReturn(search: string) {
  const params = new URLSearchParams(search);
  params.delete('marketLotId');
  return {
    pathname: '/functions/sales/overview',
    search: params.toString(),
    hash: '#sales-market',
  };
}
export default function ExecutionForm() {
  const location = useLocation(),
    { id: routeId, documentId } = useParams(),
    id = documentId ?? routeId,
    parent = pageFor(useResolvedPath('.').pathname),
    mode = location.pathname.endsWith('/copy')
      ? 'copy'
      : location.pathname.endsWith('/new')
        ? 'new'
        : 'edit',
    nested =
      mode === 'new'
        ? /\/(receipts|shipments|dispatch|receive|discrepancy|reversal|returns)\/new$/u.exec(
            location.pathname,
          )?.[1]
        : undefined,
    sourceRecord = useExecutionQuery<{ data: ExecutionRecord }>(
      `${parent.api}/${id}`,
      {},
      !!id,
    ),
    config = nested
      ? executionPages.find(
          (page) =>
            page.kind ===
            (['receipts', 'receive', 'reversal'].includes(nested) ||
            (nested === 'returns' &&
              sourceRecord.data?.data.kind !== 'purchaseReceipt')
              ? 'inbounds'
              : 'outbounds'),
        )!
      : parent,
    pageKey =
      mode === 'new'
        ? nested
          ? documentId
            ? `${parent.page}-execution-document-${nested}`
            : `${parent.page}-${nested}-new`
          : `${parent.page}-new`
        : documentId
          ? `${parent.page}-execution-document-edit`
          : `${parent.page}-edit`,
    capabilities = useExecutionQuery<{ data: Capabilities }>(
      `${parent.api}/${id}/capabilities`,
      {},
      !!id && mode !== 'new',
    ),
    create = useExecutionCan(config.resource, 'create'),
    clock = useExecutionQuery<Page<Choice>>(
      `${config.api}/companies`,
      { page: 1, pageSize: 1 },
      // Edited and copied documents keep their recorded business date.
      mode === 'new' && create.can,
    ),
    { t } = useTranslation(),
    dealId =
      config.kind === 'salesOrders' && mode === 'new'
        ? (new URLSearchParams(location.search).get('marketLotId') ?? '')
        : '',
    dealCompany = useCurrentCompany(),
    dealFields = usePageFieldVisibility(pageKey),
    dealBoard = useMarket(
      dealCompany?.id ??
        new URLSearchParams(location.search).get('subjectId') ??
        '',
      !!dealId && create.can,
    ),
    deal =
      dealId && dealFields.writable('execution.document.line', 'unitPrice')
        ? salesQuote(dealBoard.data, dealId)
        : undefined,
    [opened, setOpened] = useState<{
      identity: string;
      record?: ExecutionRecord;
    }>(),
    identity = [
      location.pathname,
      id,
      dealId,
      dealId ? dealCompany?.id : '',
    ].join(':');
  if (opened && opened.identity !== identity) setOpened(undefined);
  if (
    !opened &&
    mode === 'new' &&
    (!dealId || (!dealBoard.isFetching && !!deal)) &&
    create.can &&
    clock.data &&
    !clock.isFetching &&
    (!nested || (sourceRecord.data && !sourceRecord.isFetching))
  )
    setOpened({
      identity,
      record: nested ? sourceRecord.data?.data : undefined,
    });
  if (
    !opened &&
    mode !== 'new' &&
    sourceRecord.data &&
    capabilities.data &&
    !sourceRecord.isFetching &&
    !capabilities.isFetching
  )
    setOpened({ identity, record: sourceRecord.data.data });
  const allowed =
      mode === 'new'
        ? create.can
        : capabilities.data?.data.actions[mode === 'copy' ? 'copy' : 'update']
            ?.enabled,
    title = t(
      ui(
        mode === 'new'
          ? `create.${config.kind}`
          : mode === 'copy'
            ? 'actions.copy'
            : 'edit',
      ),
    );
  return (
    <RouteChildPage>
      <PageContainer>
        {mode === 'copy' &&
        sourceRecord.data &&
        !canCopyExecution(parent, sourceRecord.data.data.status) ? (
          <>
            <BackButton
              to={dealId ? salesMarketReturn(location.search) : undefined}
            />
            <p role='status'>{t(ui('copyCancelledOnly'))}</p>
          </>
        ) : nested &&
          sourceRecord.data &&
          !canStartDocument(parent, nested, sourceRecord.data.data) ? (
          <>
            <BackButton
              to={dealId ? salesMarketReturn(location.search) : undefined}
            />
            <EmptyState type='inapplicable' />
          </>
        ) : dealId &&
          (dealBoard.isError ||
            (!dealFields.loading &&
              dealBoard.isSuccess &&
              !dealBoard.isFetching &&
              !deal)) ? (
          <>
            <BackButton
              to={dealId ? salesMarketReturn(location.search) : undefined}
            />
            <p role='alert'>{t(ui('unavailableQuote'))}</p>
          </>
        ) : opened?.identity === identity && allowed ? (
          <FormBody
            deal={deal}
            key={identity}
            config={config}
            mode={mode}
            initial={opened.record}
            nested={nested}
            title={title}
            date={clock.data?.meta.businessDate ?? ''}
            pageKey={pageKey}
          />
        ) : sourceRecord.error ||
          capabilities.error ||
          (mode === 'new' && clock.error) ? (
          <>
            <BackButton
              to={dealId ? salesMarketReturn(location.search) : undefined}
            />
            <ErrorNotice
              error={sourceRecord.error ?? capabilities.error ?? clock.error}
              retry={() => {
                void sourceRecord.refetch();
                void capabilities.refetch();
                if (mode === 'new') void clock.refetch();
              }}
            />
          </>
        ) : create.isPending ||
          sourceRecord.isFetching ||
          capabilities.isFetching ||
          (mode === 'new' && clock.isFetching) ||
          (!opened && allowed) ? (
          <Loading kind='form' />
        ) : (
          <>
            <BackButton
              to={dealId ? salesMarketReturn(location.search) : undefined}
            />
            <EmptyState type='restricted' />
          </>
        )}
      </PageContainer>
    </RouteChildPage>
  );
}
function FormBody({
  deal,
  config,
  mode,
  initial,
  nested,
  title,
  date,
  pageKey,
}: {
  deal?: ReturnType<typeof salesQuote>;
  config: ExecutionPage;
  mode: 'new' | 'edit' | 'copy';
  initial?: ExecutionRecord;
  nested?: string;
  title: string;
  date: string;
  pageKey?: string;
}) {
  const pageFields = usePageFieldVisibility(pageKey ?? '');
  const { t, i18n } = useTranslation(),
    location = useLocation(),
    navigate = useNavigate(),
    ownPath = useResolvedPath('.').pathname,
    api = useApiClient(),
    cache = useQueryClient(),
    toast = useToaster(),
    errorText = useExecutionError(),
    refresh = useExecutionRefresh(),
    key = useRequestKey(),
    discard = useDiscard(),
    scope = useCurrentCompany(),
    submitCan = useExecutionCan(config.resource, 'submit'),
    postCan = useExecutionCan(config.resource, 'post'),
    startCan = useExecutionCan(config.resource, 'start'),
    validTypes: Partial<Record<import('./model.js').DocumentKind, boolean>> = {
      productionIssue: useExecutionCan('warehouse.documents', 'productionIssue')
        .can,
      productionReceipt: useExecutionCan(
        'warehouse.documents',
        'productionReceipt',
      ).can,
      initial: useExecutionCan('warehouse.documents', 'initial').can,
      loss: useExecutionCan('warehouse.documents', 'loss').can,
      qualityTransfer: useExecutionCan('warehouse.documents', 'quality').can,
      transferDispatch: useExecutionCan('warehouse.transfers', 'dispatch').can,
      transferReceipt: useExecutionCan('warehouse.transfers', 'receive').can,
      transferDiscrepancy: useExecutionCan('warehouse.transfers', 'discrepancy')
        .can,
      reversal: useExecutionCan('warehouse.documents', 'reverse').can,
    },
    params = new URLSearchParams(location.search),
    prRequestId =
      config.kind === 'purchaseOrders' && mode === 'new'
        ? (params.get('requestId') ?? '')
        : '',
    prRequestIdsParam =
      config.kind === 'purchaseOrders' && mode === 'new'
        ? (params.get('requestIds') ?? '')
        : '',
    prRequestIds = prRequestIdsParam
      ? [
          ...new Set(
            prRequestIdsParam
              .split(',')
              .map((v) => v.trim())
              .filter(Boolean),
          ),
        ]
      : prRequestId
        ? [prRequestId]
        : [],
    prRequestKey = prRequestIds.join(','),
    prLineKey = prRequestKey ? (params.get('requestLineIds') ?? '') : '',
    prSelectionKey = [prRequestKey, prLineKey].join(':'),
    initialDraft = () => {
      if (mode === 'edit' && initial) return recordDraft(initial);
      if (mode === 'copy' && initial) {
        const copy = recordDraft(initial);
        copy.lines = copiedLines(config, copy.lines);
        if (config.kind === 'salesOrders' && linkedSale(copy.sourceRef)) {
          copy.sourceRef = '';
          copy.sourceDoc = '';
          copy.lines = copy.lines.map((l) => ({ ...l, unitPrice: null }));
        }
        return copy;
      }
      const value = blankDraft(
        initial?.subjectId ?? scope?.id ?? params.get('subjectId') ?? '',
        date,
      );
      if (isOrder(config) && value.occurredOn && !value.period) {
        value.period = value.occurredOn.slice(0, 7);
      }
      if (config.kind === 'purchaseOrders') {
        value.demandMode = 'request';
        value.taxRate = '13';
      }
      value.warehouseId = params.get('warehouseId') ?? '';
      if (deal) {
        value.warehouseId = deal.lot.warehouseId;
        value.sourceRef = 'erp-sale-' + deal.lot.id;
        value.sourceDoc = t(ui('quoteSource')) + ' #' + deal.lot.goodsId;
        value.currency = 'CNY';
        value.lines = [
          {
            id: randomUuid(),
            selection: {
              kind: 'known',
              subjectId: value.subjectId,
              skuId: deal.lot.skuId,
              unitId: deal.unitId,
              quantity: deal.lot.quantity,
            },
            unitPrice: deal.price,
            notes: '',
          },
        ];
        return value;
      }
      const kinds = config.kind === 'outbounds' ? outboundKinds : inboundKinds;
      value.kind =
        kinds.find((kind) => kind === params.get('kind')) ??
        (config.kind === 'outbounds' ? 'issue' : 'purchaseReceipt');
      if (!nested && params.get('sourceId')) {
        value.sourceId = params.get('sourceId') ?? '';
      }
      if (nested && initial) {
        value.warehouseId =
          nested === 'receive'
            ? (initial.destinationWarehouseId ?? '')
            : initial.warehouseId;
        value.sourceId = initial.id;
        value.kind = (
          {
            receipts: 'purchaseReceipt',
            shipments: 'salesShipment',
            dispatch: 'transferDispatch',
            receive: 'transferReceipt',
            discrepancy: 'transferDiscrepancy',
            reversal: 'reversal',
            returns:
              initial.kind === 'purchaseReceipt'
                ? 'purchaseReturn'
                : initial.kind === 'salesShipment'
                  ? 'salesReturn'
                  : 'issueReturn',
          } as Record<string, DocumentKind>
        )[nested];
      }
      return value;
    },
    [draft, setDraft] = useState<Draft>(initialDraft),
    fixedDeal =
      config.kind === 'salesOrders' &&
      (!!deal || (linkedSale(initial?.sourceRef) && mode === 'edit')),
    [baseline, setBaseline] = useState(() => structuredClone(draft)),
    [version, setVersion] = useState(initial),
    [reasonOverride, setReasonOverride] = useState<string>(),
    // A newly entered reason can describe the copy as well. Never silently
    // reuse the original reason or replace the operator's own audit note.
    reasonFor = (value: Draft) =>
      reasonOverride ??
      (config.kind === 'stockCounts' &&
      mode === 'edit' &&
      initial?.status === 'counting' &&
      !same(value, baseline)
        ? t(ui('countEditReason'))
        : undefined) ??
      (mode === 'copy' && value.reason !== baseline.reason ? value.reason : ''),
    changeReason = reasonFor(draft),
    [attempted, setAttempted] = useState(false),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [committed, setCommitted] = useState<ExecutionRecord>(),
    [conflicted, setConflicted] = useState(false),
    [autoWarehouseKey, setAutoWarehouseKey] = useState(''),
    [autoSourceKey, setAutoSourceKey] = useState(''),
    [autoPrKey, setAutoPrKey] = useState(''),
    [poolPosition, setPoolPosition] = useState({ subjectId: '', page: 1 }),
    poolPage =
      !prRequestKey && poolPosition.subjectId === draft.subjectId
        ? poolPosition.page
        : 1,
    poolSize = prRequestKey ? 100 : 10,
    [merge, setMerge] = useState<{
      record: ExecutionRecord;
      comparison: ReturnType<typeof compareDraft>;
    }>(),
    [choices, setChoices] = useState<Record<string, 'local' | 'latest'>>({}),
    lockRef = useRef(false),
    [lastAutoReason, setLastAutoReason] = useState(''),
    guard = useLeaveGuard(
      !committed && (!same(draft, baseline) || !!changeReason),
      busy,
      ownPath,
    ),
    isFormDirty = !committed && (!same(draft, baseline) || !!changeReason),
    autoDraft = useDraftAutoSave<Draft>({
      storageKey: `execution:${config.kind}:${mode}:${initial?.id ?? 'new'}`,
      value: draft,
      enabled: !fixedDeal && (mode === 'new' || mode === 'edit'),
      isDirty: isFormDirty,
    }),
    warehousesList = useExecutionQuery<Page<Choice>>(
      `${config.api}/warehouses`,
      { subjectId: draft.subjectId, page: 1, pageSize: 50 },
      mode === 'new' && !nested && !!draft.subjectId && !draft.warehouseId,
    ),
    prOptions = useExecutionQuery<Page<RequestAllocationOption>>(
      `${config.api}/requestOptions`,
      {
        subjectId: draft.subjectId,
        ...(prLineKey ? { requestLineIds: prLineKey } : {}),
        ...(prRequestIds.length === 1
          ? { requestId: prRequestIds[0] }
          : prRequestIds.length > 1
            ? { requestIds: prRequestKey }
            : {}),
        ...(mode === 'edit' && version ? { excludeOrderId: version.id } : {}),
        page: poolPage,
        pageSize: poolSize,
      },
      Boolean(
        config.kind === 'purchaseOrders' &&
        draft.subjectId &&
        (prRequestKey || draft.demandMode === 'request'),
      ),
    ),
    source = useExecutionQuery<Page<Source>>(
      `${config.api}/sourceOptions`,
      {
        kind: draft.kind,
        subjectId: draft.subjectId,
        warehouseId: draft.warehouseId,
        sourceId: draft.sourceId,
        page: 1,
        pageSize: 1,
      },
      isWarehouse(config) &&
        !!sourceField[draft.kind] &&
        !!draft.subjectId &&
        !!draft.warehouseId &&
        !!draft.sourceId,
    ),
    company = useExecutionQuery<{ data: Choice }>(
      `${config.api}/companies/${draft.subjectId}`,
      {},
      !!draft.subjectId && (!scope || scope.id !== draft.subjectId),
    ),
    warehouse = useExecutionQuery<{ data: Choice }>(
      `${config.api}/warehouses/${draft.warehouseId}`,
      { subjectId: draft.subjectId },
      !!draft.subjectId && !!draft.warehouseId,
    ),
    partner = useExecutionQuery<{ data: Choice }>(
      `${config.api}/partnerOptions/${draft.partnerId}`,
      { subjectId: draft.subjectId },
      isOrder(config) && !!draft.subjectId && !!draft.partnerId,
    ),
    destination = useExecutionQuery<{ data: Choice }>(
      `${config.api}/warehouses/${draft.destinationWarehouseId}`,
      { subjectId: draft.subjectId },
      config.kind === 'stockTransfers' &&
        !!draft.subjectId &&
        !!draft.destinationWarehouseId,
    ),
    selectedSource = source.data?.data[0];

  // Auto-select sole warehouse OR user's last-used warehouse for this (company, docKind).
  const rememberedWarehouseId =
    mode === 'new' && !nested && !draft.warehouseId
      ? readRememberedWarehouse(draft.subjectId, config.kind, draft.kind)
      : '';
  const autoWarehouse =
    mode === 'new' && !nested && !draft.warehouseId && warehousesList.data
      ? warehousesList.data.meta.total === 1
        ? warehousesList.data.data[0]
        : rememberedWarehouseId
          ? warehousesList.data.data.find((w) => w.id === rememberedWarehouseId)
          : undefined
      : undefined;
  if (
    autoWarehouse &&
    autoWarehouseKey !==
      `${draft.subjectId}:${config.kind}:${draft.kind}:${autoWarehouse.id}`
  ) {
    const nextKey = `${draft.subjectId}:${config.kind}:${draft.kind}:${autoWarehouse.id}`;
    setAutoWarehouseKey(nextKey);
    const applyWarehouse = (old: Draft): Draft =>
      old.warehouseId ? old : { ...old, warehouseId: autoWarehouse.id };
    setDraft(applyWarehouse);
    setBaseline(applyWarehouse);
  }

  // Auto-populate purchase order lines (plus supplier & delivery date) from PR (?requestId=... or ?requestIds=...).
  if (
    prRequestKey &&
    prOptions.data &&
    autoPrKey !== [draft.subjectId, prSelectionKey].join(':')
  ) {
    const nextKey = [draft.subjectId, prSelectionKey].join(':');
    setAutoPrKey(nextKey);
    if (draft.lines.length === 0) {
      const matchingItems = selectedPurchaseItems(
        prOptions.data.data,
        prRequestIds,
        prLineKey,
      );
      const mergedBySku = new Map<string, InputLine>();
      for (const item of matchingItems) {
        const converted =
          item.unitRuleId && item.unitId
            ? exactSourceQuantity(
                item.remainingQuantity,
                item.numeratorSnapshot,
                item.denominatorSnapshot,
              )
            : undefined;
        const usePackaged = Boolean(
          converted && item.unitRuleId && item.unitId,
        );
        const unitId = usePackaged ? item.unitId! : item.baseUnitId!;
        const unitRuleId = usePackaged ? item.unitRuleId! : undefined;
        const qty = usePackaged ? converted! : item.remainingQuantity;
        const mergeKey = `${item.skuId}:${unitId}:${unitRuleId ?? ''}`;
        const alloc = {
          requestId: item.requestId,
          requestLineId: item.id,
          requestVersionId: item.requestVersionId,
          baseQuantity: item.remainingQuantity,
        };
        const existing = mergedBySku.get(mergeKey);
        if (existing && existing.selection) {
          existing.selection = {
            ...existing.selection,
            quantity: sumDecimalStrings(existing.selection.quantity, qty),
          };
          existing.allocations = [...(existing.allocations ?? []), alloc];
        } else {
          mergedBySku.set(mergeKey, {
            id: randomUuid(),
            selection: {
              kind: 'known',
              subjectId: draft.subjectId,
              skuId: item.skuId!,
              unitId,
              ...(unitRuleId ? { unitRuleId } : {}),
              quantity: qty,
            },
            notes: '',
            unitPrice: null,
            allocations: [alloc],
            quality: 'qualified',
          });
        }
      }
      const openLines = [...mergedBySku.values()];
      const neededDates = matchingItems
        .map((item) => (item.neededOn ? item.neededOn.slice(0, 10) : ''))
        .filter(Boolean)
        .sort();
      const earliestNeededOn = neededDates[0] ?? '';
      const supplierIds = [
        ...new Set(matchingItems.map((item) => item.suggestedSupplierId ?? '')),
      ];
      const commonSupplierId = supplierIds.length === 1 ? supplierIds[0] : '';
      if (openLines.length > 0) {
        const applyPr = (old: Draft): Draft =>
          old.lines.length
            ? old
            : {
                ...old,
                demandMode: 'request',
                lines: openLines,
                ...(!old.deliveryOn && earliestNeededOn
                  ? { deliveryOn: earliestNeededOn }
                  : {}),
                ...(!old.partnerId && commonSupplierId
                  ? { partnerId: commonSupplierId }
                  : {}),
              };
        setDraft(applyPr);
        setBaseline(applyPr);
      }
    }
  }

  // Auto-populate warehouse document lines and default reason when an approved source loads.
  const autoSourceSyncKey =
    mode === 'new' &&
    isWarehouse(config) &&
    selectedSource &&
    selectedSource.available !== false &&
    selectedSource.id === draft.sourceId
      ? `${draft.kind}:${draft.warehouseId}:${selectedSource.id}`
      : '';
  if (autoSourceSyncKey && selectedSource && autoSourceKey !== autoSourceSyncKey) {
    setAutoSourceKey(autoSourceSyncKey);
    const nextLines =
      draft.kind !== 'reversal' && draft.lines.length === 0
        ? selectedSource.lines
            .filter(
              (item) =>
                item.remainingQuantity && item.remainingQuantity !== '0',
            )
            .map((item) => buildSourceInputLine(draft.kind, item))
            .filter((item): item is InputLine => Boolean(item))
        : undefined;
    const nextAutoReason = selectedSource.code
      ? formatSourceReason(t(ui(`kinds.${draft.kind}`)), selectedSource)
      : '';
    const shouldApplyReason =
      Boolean(nextAutoReason) &&
      (!draft.reason.trim() || draft.reason === lastAutoReason);
    const defaultPostingId =
      !draft.originalPostingId && selectedSource.postingId
        ? selectedSource.postingId
        : undefined;
    if (nextLines?.length || shouldApplyReason || defaultPostingId) {
      if (shouldApplyReason) setLastAutoReason(nextAutoReason);
      const wasClean = same(draft, baseline);
      const applySource = (old: Draft): Draft => ({
        ...old,
        ...(nextLines?.length && old.lines.length === 0
          ? { lines: nextLines }
          : {}),
        ...(shouldApplyReason &&
        (!old.reason.trim() || old.reason === lastAutoReason)
          ? { reason: nextAutoReason }
          : {}),
        ...(defaultPostingId && !old.originalPostingId
          ? { originalPostingId: defaultPostingId }
          : {}),
      });
      setDraft(applySource);
      if (wasClean && (nested || params.get('sourceId'))) {
        setBaseline(applySource);
      }
    }
  }

  const chainAction: 'submit' | 'post' | 'start' | undefined = (() => {
    if (mode === 'copy') return undefined;
    if (isOrder(config) || config.kind === 'stockTransfers') {
      return submitCan.can ? 'submit' : undefined;
    }
    if (config.kind === 'stockCounts') {
      if (mode === 'new' && startCan.can) return 'start';
      if (mode === 'edit' && version?.status === 'counting' && submitCan.can)
        return 'submit';
      return undefined;
    }
    if (isWarehouse(config) && validTypes[draft.kind] !== false) {
      if (
        [
          'productionReceipt',
          'productionIssue',
          'loss',
          'transferDiscrepancy',
        ].includes(draft.kind)
      )
        return submitCan.can ? 'submit' : undefined;
      if (postCan.can && draft.kind !== 'reversal' && draft.kind !== 'initial')
        return 'post';
    }
    return undefined;
  })();
  const update = (next: Draft) => {
      setDraft(next);
      if (attempted)
        setErrors(
          validateDraft(
            config,
            next,
            mode === 'new' ? undefined : reasonFor(next),
            selectedSource,
          ),
        );
    },
    setField = (field: keyof Draft, value: string) => {
      if (field === 'currency' && isOrder(config)) {
        const currency = value.toUpperCase();
        const clear =
          currency !== draft.currency.toUpperCase() &&
          draft.lines.some((line) => line.unitPrice?.trim());
        if (clear)
          toast.show({ type: 'info', title: t(ui('currencyReprice')) });
        update({
          ...draft,
          currency,
          lines: clear
            ? draft.lines.map((l) => ({ ...l, unitPrice: null }))
            : draft.lines,
        });
        return;
      }
      update({ ...draft, [field]: value });
    },
    clearDependency = async (
      field: 'subjectId' | 'warehouseId' | 'kind',
      value: string,
    ) => {
      if (draft[field] === value) return;
      // Approved purchase demand belongs to the company, not a destination
      // warehouse. Choosing a receiving location must preserve its allocations.
      if (field === 'warehouseId' && isOrder(config)) {
        setField(field, value);
        return;
      }
      const hasFilledLines = draft.lines.some((line) =>
        Boolean(
          line.selection?.skuId ||
          line.skuId ||
          line.quantity?.trim() ||
          line.unitPrice?.trim() ||
          line.notes?.trim() ||
          line.allocations?.length,
        ),
      );
      const keepSource = field === 'warehouseId' && draft.kind === 'issue';
      const shouldPrompt = keepSource
        ? hasFilledLines
        : hasFilledLines || Boolean(draft.sourceId);
      if (
        shouldPrompt &&
        !(await discard.ask(
          t(ui('clearSelectionTitle')),
          t(ui('clearHint')),
          t(ui('clearSelection')),
        ))
      )
        return;
      const next = {
        ...draft,
        [field]: value,
        sourceId: keepSource ? draft.sourceId : '',
        originalPostingId: keepSource ? draft.originalPostingId : '',
        ...(keepSource
          ? {}
          : draft.reason === lastAutoReason
            ? { reason: '' }
            : {}),
        lines: [],
      };
      if (!keepSource && draft.reason === lastAutoReason) {
        setLastAutoReason('');
      }
      if (field === 'subjectId') {
        next.warehouseId = '';
        next.destinationWarehouseId = '';
        next.partnerId = '';
      }
      update(next);
    },
    back = deal
      ? salesMarketReturn(location.search)
      : { pathname: '..', search: location.search },
    close = () => {
      void guard.leave().then((ok) => {
        if (ok) void navigate(back, { relative: 'route', replace: !!deal });
      });
    },
    field = (name: keyof Draft, textarea = false, required = false) => {
      if (!pageFields.visible('execution.document', name)) return null;
      const value = draft[name];
      return (
        <Field data-invalid={!!errors[name]}>
          <FieldLabel htmlFor={name}>
            {t(ui(name))}
            {required ? ' *' : ''}
          </FieldLabel>
          {textarea ? (
            <Textarea
              id={name}
              value={typeof value === 'string' ? value : ''}
              disabled={busy || !!committed}
              maxLength={
                name === 'notes' || name === 'deliveryTerms' ? 6000 : 3000
              }
              aria-invalid={!!errors[name]}
              onChange={(event) => setField(name, event.target.value)}
            />
          ) : (
            <Input
              id={name}
              value={typeof value === 'string' ? value : ''}
              disabled={
                busy || !!committed || (fixedDeal && name === 'currency')
              }
              maxLength={name === 'currency' ? 3 : 200}
              aria-invalid={!!errors[name]}
              onChange={(event) => setField(name, event.target.value)}
            />
          )}{' '}
          {errors[name] && <FieldError>{t(ui(errors[name]))}</FieldError>}
        </Field>
      );
    };
  const showSaved = async (saved: ExecutionRecord) => {
    cache.setQueryData(['execution', `${config.api}/${saved.id}`, {}], {
      data: saved,
    });
    void refresh();
    guard.complete();
    const target =
      nested === 'reversal'
        ? {
            pathname: `${config.base}/${saved.id}`,
            search: `?subjectId=${encodeURIComponent(saved.subjectId)}`,
          }
        : nested
          ? { pathname: '..', search: location.search }
          : {
              pathname: config.base + '/' + saved.id,
              search: deal ? '?subjectId=' + saved.subjectId : location.search,
            };
    void navigate(target, { replace: true, relative: 'route' });
  };
  const saveDisabled =
    (isWarehouse(config) && validTypes[draft.kind] === false) ||
    busy ||
    conflicted ||
    !!merge ||
    (!!draft.sourceId &&
      (source.isFetching ||
        !!source.error ||
        !selectedSource ||
        selectedSource.available === false ||
        (draft.kind !== 'reversal' &&
          !draft.lines.length &&
          sourceIsExhausted(selectedSource.lines))));
  const save = async (
    event: FormEvent,
    followUp?: 'submit' | 'post' | 'start',
  ) => {
    event.preventDefault();
    if (lockRef.current || committed || saveDisabled) return;
    setAttempted(true);
    const validation = validateDraft(
      config,
      draft,
      mode === 'new' ? undefined : changeReason,
      selectedSource,
    );
    if (config.kind === 'stockCounts' && followUp === 'submit')
      Object.assign(
        validation,
        countSubmissionErrors(draft.lines, initial?.lines ?? []),
      );
    setErrors(validation);
    if (Object.keys(validation).length) {
      const keys = Object.keys(validation);
      revealFormError({
        targetIds: keys,
        count: keys.length,
        message:
          validation.lines && keys.length === 1
            ? t(ui('linesRequired'))
            : t(ui('formErrorsCount'), { count: keys.length }),
      });
      return;
    }
    lockRef.current = true;
    setBusy(true);
    setError(undefined);
    const content = requestContent(config, {
        ...draft,
        originalPostingId:
          draft.originalPostingId || selectedSource?.postingId || '',
      }),
      body = {
        content,
        ...(mode !== 'new' && version
          ? {
              version: version.revision,
              lifecycleVersion: version.lifecycleVersion,
              reason: changeReason.trim(),
            }
          : {}),
      };
    try {
      const result = await api.request<{ data: ExecutionRecord }>({
        path:
          mode === 'new'
            ? config.api
            : mode === 'copy'
              ? `${config.api}/${version!.id}/copy`
              : `${config.api}/${version!.id}`,
        method: mode === 'edit' ? 'PATCH' : 'POST',
        json: { ...body, requestKey: key.for(body) },
      });
      setCommitted(result.data);
      setBaseline(draft);
      if (draft.subjectId && draft.warehouseId) {
        saveRememberedWarehouse(
          draft.subjectId,
          config.kind,
          draft.kind,
          draft.warehouseId,
        );
      }
      autoDraft.clearDraft();
      if (followUp) {
        const actionTitle = t(ui(`actions.${followUp}`));
        try {
          const transitionBody = {
            version: result.data.revision,
            lifecycleVersion: result.data.lifecycleVersion,
            reason: draft.reason.trim() || actionTitle,
          };
          await api.request({
            path: `${config.api}/${result.data.id}/${followUp}`,
            method: 'POST',
            json: {
              ...transitionBody,
              requestKey: key.for({
                followUp,
                id: result.data.id,
                ...transitionBody,
              }),
            },
          });
          toast.show({
            type: 'success',
            title: t(ui('savedAndActionSucceeded'), { action: actionTitle }),
          });
        } catch (transitionError) {
          toast.show({
            type: 'warning',
            title: t(ui('savedTransitionFailed'), { action: actionTitle }),
            description: errorText(transitionError),
          });
        }
      } else {
        toast.show({ type: 'success', title: t(ui('saved')) });
      }
      try {
        const latest = await api.request<{ data: ExecutionRecord }>({
          path: `${config.api}/${result.data.id}`,
        });
        await showSaved(latest.data);
      } catch (readError) {
        setError(readError);
      }
    } catch (writeError) {
      setError(writeError);
      if (writeError instanceof ApiClientError && writeError.status === 409)
        setConflicted(true);
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };
  const readConflict = async () => {
    if (lockRef.current || !version) return;
    lockRef.current = true;
    setBusy(true);
    try {
      const latest = await api.request<{ data: ExecutionRecord }>({
        path: `${config.api}/${version.id}`,
      });
      if (!['draft', 'counting'].includes(latest.data.status))
        throw new Error('Latest record is not editable');
      setMerge({
        record: latest.data,
        comparison: compareDraft(baseline, draft, recordDraft(latest.data)),
      });
      setChoices({});
      setError(undefined);
    } catch (readError) {
      setError(readError);
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };
  useHotkeys(
    [
      {
        key: 's',
        ctrlOrMeta: true,
        allowInInput: true,
        handler: () => {
          if (!busy && !committed) {
            const formEl = document.querySelector<HTMLFormElement>('form');
            formEl?.requestSubmit();
          }
        },
      },
    ],
    !busy && !committed,
  );
  return (
    <>
      <BackButton to={deal ? back : undefined} />
      <PageHeader
        title={title}
        description={
          initial && !nested
            ? initial.code
            : isWarehouse(config)
              ? t(
                  ui(
                    ['productionIssue', 'productionReceipt'].includes(
                      draft.kind,
                    )
                      ? 'manualProduction'
                      : 'warehouseHint',
                  ),
                )
              : t(ui(`descriptions.${config.kind}`))
        }
      />
      {autoDraft.hasDraft && autoDraft.savedDraft && !isFormDirty ? (
        <Alert className='mb-3'>
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>
              {t('enterprise.draft.found', {
                time: new Date(
                  autoDraft.savedDraft.savedAt,
                ).toLocaleTimeString(),
              })}
            </span>
            <span className='flex items-center gap-2'>
              <Button
                type='button'
                size='sm'
                onClick={() => {
                  if (autoDraft.savedDraft) {
                    setDraft(autoDraft.savedDraft.data);
                    autoDraft.clearDraft();
                    toast.show({
                      type: 'success',
                      title: t('enterprise.draft.restored'),
                    });
                  }
                }}
              >
                {t('enterprise.draft.restore')}
              </Button>
              <Button
                type='button'
                size='sm'
                variant='ghost'
                onClick={autoDraft.dismissPrompt}
              >
                {t('enterprise.draft.discard')}
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      {!!error && (
        <ErrorNotice
          error={error}
          committed={!!committed}
          retry={
            committed
              ? () => {
                  if (lockRef.current) return;
                  lockRef.current = true;
                  setBusy(true);
                  void api
                    .request<{ data: ExecutionRecord }>({
                      path: `${config.api}/${committed.id}`,
                    })
                    .then((result) => showSaved(result.data))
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
      {source.error && draft.sourceId && (
        <ErrorNotice error={source.error} retry={() => void source.refetch()} />
      )}
      {draft.sourceId &&
        draft.warehouseId &&
        !source.isPending &&
        !source.error &&
        (!selectedSource || selectedSource.available === false) && (
          <p role='alert' className='text-sm text-destructive'>
            {t(
              ui(
                draft.kind.startsWith('transfer') &&
                  selectedSource?.available === false
                  ? 'transferApprovalMissing'
                  : 'unavailable',
              ),
            )}
          </p>
        )}
      {conflicted && !merge && (
        <div>
          <Button
            variant='outline'
            disabled={busy}
            onClick={() => void readConflict()}
          >
            {t(ui('readAgain'))}
          </Button>
        </div>
      )}
      {merge && (
        <Card>
          <CardHeader>
            <CardTitle>{t(ui('conflict'))}</CardTitle>
          </CardHeader>
          <CardContent className='grid gap-5'>
            <p className='text-sm text-muted-foreground'>
              {t(ui('mergeHint'))}
            </p>
            {merge.comparison.conflicts.map((conflict, index) => (
              <fieldset
                key={conflict.key}
                className='grid gap-3 rounded-lg border p-4'
              >
                <legend className='px-1 text-sm font-medium'>
                  {t(
                    ui(
                      conflict.field === 'subjectId'
                        ? 'company'
                        : conflict.field === 'partnerId'
                          ? config.kind === 'purchaseOrders'
                            ? 'supplier'
                            : 'customer'
                          : conflict.field === 'sourceId'
                            ? 'source'
                            : conflict.field,
                    ),
                  )}{' '}
                  · {index + 1}
                </legend>
                <div className='grid gap-3 sm:grid-cols-2'>
                  <ConflictValue
                    label={t(ui('local'))}
                    value={conflict.local}
                  />
                  <ConflictValue
                    label={t(ui('latest'))}
                    value={conflict.latest}
                  />
                </div>
                <RadioGroup
                  value={choices[conflict.key] ?? ''}
                  onValueChange={(value) =>
                    setChoices((old) => ({
                      ...old,
                      [conflict.key]: value as 'local' | 'latest',
                    }))
                  }
                >
                  <Label className='flex items-center gap-2'>
                    <RadioGroupItem value='local' />
                    {t(ui('keepLocal'))}
                  </Label>
                  <Label className='flex items-center gap-2'>
                    <RadioGroupItem value='latest' />
                    {t(ui('useLatest'))}
                  </Label>
                </RadioGroup>
              </fieldset>
            ))}
            <div className='flex justify-end'>
              <Button
                type='button'
                variant='outline'
                disabled={
                  busy ||
                  merge.comparison.conflicts.some((item) => !choices[item.key])
                }
                onClick={() => {
                  const latest = recordDraft(merge.record),
                    next = applyDraftMerge(merge.comparison, choices);
                  setBaseline(latest);
                  setVersion(merge.record);
                  setDraft(next);
                  setMerge(undefined);
                  setConflicted(false);
                  setErrors(
                    validateDraft(config, next, changeReason, selectedSource),
                  );
                  key.reset();
                  toast.show({
                    type: 'success',
                    title: t(ui('unsavedSelection')),
                  });
                }}
              >
                {t(ui('applyMerge'))}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      <form
        noValidate
        className='grid gap-6'
        onSubmit={(event) => void save(event)}
        aria-busy={busy}
      >
        <fieldset disabled={busy || !!committed} className='grid min-w-0 gap-6'>
          {deal && (
            <Card>
              <CardHeader>
                <CardTitle>
                  {t(ui('quoteSource'))} #{deal.lot.goodsId} ·{' '}
                  {deal.lot.product}
                </CardTitle>
              </CardHeader>
              <CardContent className='space-y-1 text-sm'>
                <p className='text-muted-foreground'>
                  {scope?.name || company.data?.data?.name} ·{' '}
                  {deal.warehouseName}
                </p>
                <p className='flex flex-wrap items-center gap-x-4 tabular-nums'>
                  <span>
                    {deal.lot.quantity} {deal.lot.unit} × ¥{deal.price}/
                    {deal.lot.unit}
                  </span>
                  <strong>
                    {t(ui('market.confirmTotal'))} ¥
                    {quoteAmount(deal.lot.quantity, deal.price, i18n.language)}{' '}
                    CNY
                  </strong>
                </p>
                <p>
                  {t(ui('market.bidder'))} · {deal.lot.snapshot?.buyer || '—'}
                </p>
                <p className='text-muted-foreground'>
                  {t(ui('quoteCustomer'))}
                </p>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>{t(ui('details'))}</CardTitle>
            </CardHeader>
            <CardContent className='grid gap-5 md:grid-cols-2'>
              {!deal && (
                <>
                  {scope ? (
                    <CompanyIdentity
                      company={
                        scope.id === draft.subjectId
                          ? scope
                          : (company.data?.data ??
                            initial?.display.company ??
                            scope)
                      }
                      hint={
                        isOrder(config) ? t('companyScope.fromIdentity') : ''
                      }
                    />
                  ) : (
                    <ReferencePicker<Choice>
                      id='subjectId'
                      label={`${t(ui('company'))} *`}
                      queryPath={`${config.api}/companies`}
                      value={draft.subjectId}
                      selectionLoading={company.isFetching}
                      selected={company.data?.data ?? initial?.display.company}
                      disabled={
                        mode === 'edit' || !!nested || busy || fixedDeal
                      }
                      error={
                        errors.subjectId ? t(ui(errors.subjectId)) : undefined
                      }
                      onChange={(value) =>
                        void clearDependency('subjectId', value)
                      }
                    />
                  )}
                  <ReferencePicker<Choice>
                    id='warehouseId'
                    label={`${t(ui(config.kind === 'stockTransfers' ? 'sourceSite' : 'warehouse'))} *`}
                    queryPath={`${config.api}/warehouses`}
                    query={{ subjectId: draft.subjectId }}
                    value={draft.warehouseId}
                    selectionLoading={warehouse.isFetching}
                    selected={
                      warehouse.data?.data ?? initial?.display.warehouse
                    }
                    disabled={
                      fixedDeal ||
                      !draft.subjectId ||
                      !!nested ||
                      (mode === 'edit' && config.kind === 'stockCounts') ||
                      busy
                    }
                    error={
                      errors.warehouseId ? t(ui(errors.warehouseId)) : undefined
                    }
                    onChange={(value) =>
                      void clearDependency('warehouseId', value)
                    }
                  />
                </>
              )}
              {isOrder(config) && (
                <>
                  <ReferencePicker<Choice>
                    id='partnerId'
                    label={`${t(ui(config.kind === 'purchaseOrders' ? 'supplier' : 'customer'))} *`}
                    queryPath={`${config.api}/partnerOptions`}
                    query={{ subjectId: draft.subjectId }}
                    value={draft.partnerId}
                    selectionLoading={partner.isFetching}
                    selected={partner.data?.data ?? initial?.display.partner}
                    disabled={!draft.subjectId || busy}
                    error={
                      errors.partnerId ? t(ui(errors.partnerId)) : undefined
                    }
                    onChange={(value) => {
                      void (async () => {
                        if (
                          fixedDeal ||
                          !draft.partnerId ||
                          draft.partnerId === value ||
                          !draft.lines.some((line) => line.unitPrice?.trim())
                        ) {
                          setField('partnerId', value);
                          return;
                        }
                        if (
                          await discard.ask(
                            t(
                              ui(
                                config.kind === 'salesOrders'
                                  ? 'customerChange'
                                  : 'changePrices',
                              ),
                            ),
                            t(
                              ui(
                                config.kind === 'salesOrders'
                                  ? 'customerReset'
                                  : 'resetPrices',
                              ),
                            ),
                            t(ui('reprice')),
                          )
                        )
                          update({
                            ...draft,
                            partnerId: value,
                            lines: draft.lines.map((line) => ({
                              ...line,
                              unitPrice: null,
                            })),
                          });
                      })();
                    }}
                  />
                  {!deal && field('currency', false, true)}
                  {config.kind === 'purchaseOrders' && (
                    <Field data-invalid={!!errors.taxRate}>
                      <FieldLabel htmlFor='taxRate'>
                        {t(ui('taxRate'))}
                      </FieldLabel>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <div className='relative w-28'>
                          <Input
                            id='taxRate'
                            inputMode='decimal'
                            className='pr-7 tabular-nums'
                            value={draft.taxRate}
                            disabled={busy || !!committed}
                            placeholder='13'
                            aria-invalid={!!errors.taxRate}
                            onChange={(event) =>
                              setField('taxRate', event.target.value)
                            }
                          />
                          <span className='pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground'>
                            %
                          </span>
                        </div>
                        {(['0', '3', '6', '9', '13'] as const).map((preset) => (
                          <Button
                            key={preset}
                            type='button'
                            size='sm'
                            variant={
                              draft.taxRate.trim() === preset
                                ? 'default'
                                : 'outline'
                            }
                            disabled={busy || !!committed}
                            onClick={() => setField('taxRate', preset)}
                          >
                            {preset}%
                          </Button>
                        ))}
                      </div>
                      <p className='text-xs text-muted-foreground'>
                        {t(ui('taxRateHint'))}
                      </p>
                      {errors.taxRate && (
                        <FieldError>{t(ui(errors.taxRate))}</FieldError>
                      )}
                    </Field>
                  )}
                  <Field>
                    <FieldLabel>{t(ui('deliveryOn'))}</FieldLabel>
                    <DatePicker
                      value={draft.deliveryOn}
                      label={t(ui('deliveryOn'))}
                      onChange={(value) => setField('deliveryOn', value)}
                    />
                  </Field>
                  <Collapsible
                    defaultOpen={
                      !!(
                        draft.notes ||
                        draft.deliveryTerms ||
                        draft.reason ||
                        (!fixedDeal && (draft.sourceDoc || draft.sourceRef))
                      )
                    }
                    className='order-last rounded-lg border p-3 md:col-span-2'
                  >
                    <CollapsibleTrigger
                      type='button'
                      className='underline-offset-4 hover:underline cursor-pointer text-sm font-medium text-muted-foreground select-none'
                    >
                      {t(
                        ui(
                          config.kind === 'purchaseOrders'
                            ? 'purchaseExtras'
                            : 'salesExtras',
                        ),
                      )}
                    </CollapsibleTrigger>
                    <CollapsibleContent keepMounted>
                      <div className='mt-4 grid gap-4 md:grid-cols-3'>
                        <>
                          {field('deliveryTerms', true)}
                          {field('reason', true)}
                          {field('notes', true)}
                        </>
                        {field('period')}
                        {!fixedDeal && field('sourceRef')}
                        {!fixedDeal && field('sourceDoc')}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                </>
              )}
              {config.kind === 'stockTransfers' && (
                <ReferencePicker<Choice>
                  id='destinationWarehouseId'
                  label={`${t(ui('destinationWarehouse'))} *`}
                  queryPath={`${config.api}/warehouses`}
                  query={{ subjectId: draft.subjectId }}
                  value={draft.destinationWarehouseId}
                  selectionLoading={destination.isFetching}
                  selected={
                    destination.data?.data ??
                    initial?.display.destinationWarehouse
                  }
                  disabled={!draft.subjectId || busy}
                  error={
                    errors.destinationWarehouseId
                      ? t(ui(errors.destinationWarehouseId))
                      : undefined
                  }
                  isOptionDisabled={(option) => option.id === draft.warehouseId}
                  onChange={(value) =>
                    setField('destinationWarehouseId', value)
                  }
                />
              )}
              <Field data-invalid={!!errors.occurredOn}>
                <FieldLabel>{t(ui('occurredOn'))} *</FieldLabel>
                <DatePicker
                  id='occurredOn'
                  value={draft.occurredOn}
                  label={t(ui('occurredOn'))}
                  disabled={busy}
                  onChange={(value) => {
                    if (isOrder(config)) {
                      const prevDerived = draft.occurredOn
                        ? draft.occurredOn.slice(0, 7)
                        : '';
                      const nextPeriod =
                        !draft.period || draft.period === prevDerived
                          ? value
                            ? value.slice(0, 7)
                            : ''
                          : draft.period;
                      const reprice =
                        config.kind === 'salesOrders' &&
                        !fixedDeal &&
                        draft.occurredOn !== value &&
                        draft.lines.some((row) => !!row.unitPrice);
                      if (reprice)
                        toast.show({
                          type: 'info',
                          title: t(ui('salesDateChange')),
                        });
                      update({
                        ...draft,
                        ...(reprice
                          ? {
                              lines: draft.lines.map((line) => ({
                                ...line,
                                unitPrice: null,
                              })),
                            }
                          : {}),
                        occurredOn: value,
                        period: nextPeriod,
                      });
                    } else {
                      setField('occurredOn', value);
                    }
                  }}
                />
                {errors.occurredOn && (
                  <FieldError>{t(ui(errors.occurredOn))}</FieldError>
                )}
              </Field>
              {isWarehouse(config) && (
                <>
                  <Field>
                    <FieldLabel>{t(ui('sourceType'))}</FieldLabel>
                    <StaticSelect
                      label={t(ui('sourceType'))}
                      selectedLabel={t(ui(`kinds.${draft.kind}`))}
                      value={draft.kind}
                      disabled={mode === 'edit' || !!nested || busy}
                      items={(config.kind === 'inbounds'
                        ? inboundKinds
                        : outboundKinds
                      )
                        .filter((kind) => validTypes[kind] !== false)
                        .map((value) => ({
                          value,
                          label: t(ui(`kinds.${value}`)),
                        }))}
                      onChange={(value) => void clearDependency('kind', value)}
                    />
                  </Field>
                  {sourceField[draft.kind] && (
                    <ReferencePicker<Source>
                      id='sourceId'
                      label={`${t(ui('source'))} *`}
                      queryPath={`${config.api}/sourceOptions`}
                      query={{
                        subjectId: draft.subjectId,
                        warehouseId: draft.warehouseId,
                        kind: draft.kind,
                      }}
                      value={draft.sourceId}
                      selectionLoading={source.isFetching}
                      selected={
                        selectedSource ??
                        (initial?.lines[0]?.sourceSnapshot
                          ? {
                              id: initial.lines[0].sourceSnapshot.id,
                              code: initial.lines[0].sourceSnapshot.code,
                              lines: [],
                              subjectId: draft.subjectId,
                              warehouseId: draft.warehouseId,
                              status: '',
                              revision: 0,
                              lifecycleVersion: 0,
                            }
                          : undefined)
                      }
                      selectedLabel={(item) => {
                        const party = sourcePrimaryParty(item);
                        return item.code ? (
                          <span className='inline-flex min-w-0 items-center gap-1'>
                            <IssueNumber code={item.code} compact />
                            {party ? (
                              <span className='truncate'>· {party}</span>
                            ) : null}
                          </span>
                        ) : (
                          ''
                        );
                      }}
                      isOptionDisabled={(item) =>
                        item.available === false ||
                        (draft.kind !== 'reversal' &&
                          (!item.lines.length || sourceIsExhausted(item.lines)))
                      }
                      renderOption={(item) => (
                        <IssueSourceOption item={item} kind={draft.kind} />
                      )}
                      disabled={
                        !draft.subjectId ||
                        !draft.warehouseId ||
                        !!nested ||
                        busy
                      }
                      error={
                        errors.sourceId ? t(ui(errors.sourceId)) : undefined
                      }
                      onChange={(value, item) => {
                        void (async () => {
                          if (
                            draft.lines.length &&
                            !(await discard.ask(
                              t(ui('clearSelectionTitle')),
                              t(ui('clearHint')),
                              t(ui('clearSelection')),
                            ))
                          )
                            return;
                          const nextLines =
                            mode === 'new' &&
                            draft.kind !== 'reversal' &&
                            item &&
                            item.available !== false
                              ? item.lines
                                  .filter(
                                    (line) =>
                                      line.remainingQuantity &&
                                      line.remainingQuantity !== '0',
                                  )
                                  .map((line) =>
                                    buildSourceInputLine(draft.kind, line),
                                  )
                                  .filter((line): line is InputLine =>
                                    Boolean(line),
                                  )
                              : [];
                          if (item) {
                            setAutoSourceKey(
                              `${draft.kind}:${draft.warehouseId}:${item.id}`,
                            );
                          } else {
                            setAutoSourceKey('');
                          }
                          const nextAutoReason = item?.code
                            ? formatSourceReason(
                                t(ui(`kinds.${draft.kind}`)),
                                item,
                              )
                            : '';
                          const prevAutoReason = lastAutoReason;
                          const shouldReplaceReason =
                            !draft.reason.trim() ||
                            draft.reason === prevAutoReason;
                          if (shouldReplaceReason) {
                            setLastAutoReason(nextAutoReason);
                          }
                          update({
                            ...draft,
                            sourceId: value,
                            originalPostingId: item?.postingId ?? '',
                            reason: shouldReplaceReason
                              ? nextAutoReason
                              : draft.reason,
                            lines: nextLines,
                          });
                        })();
                      }}
                    />
                  )}
                </>
              )}
              {isWarehouse(config) &&
                draft.kind === 'initial' &&
                field('initializationReference', false, true)}
              {isWarehouse(config) &&
                draft.kind === 'loss' &&
                field('lossEvidence', true, true)}
              {isWarehouse(config) &&
                draft.kind === 'qualityTransfer' &&
                field('inspectionEvidence', true, true)}
              {isWarehouse(config) &&
                ['reversal', 'transferDiscrepancy'].includes(draft.kind) &&
                field('evidence', true, true)}
              {isWarehouse(config) &&
                ['productionReceipt', 'productionIssue'].includes(
                  draft.kind,
                ) && (
                  <div className='grid gap-4 rounded-lg border p-4 md:col-span-2 md:grid-cols-2'>
                    {(['reference', 'title', 'description'] as const).map(
                      (name) => (
                        <Field
                          key={name}
                          data-invalid={!!errors[`productionEvidence.${name}`]}
                        >
                          <FieldLabel htmlFor={`productionEvidence.${name}`}>
                            {t(
                              ui(
                                (
                                  {
                                    reference: 'productionReference',
                                    title: 'productionTitle',
                                    description: 'productionDescription',
                                  } as const
                                )[name],
                              ),
                            )}{' '}
                            *
                          </FieldLabel>
                          <Textarea
                            id={`productionEvidence.${name}`}
                            value={draft.productionEvidence[name]}
                            maxLength={name === 'description' ? 6000 : 200}
                            onChange={(event) =>
                              update({
                                ...draft,
                                productionEvidence: {
                                  ...draft.productionEvidence,
                                  [name]: event.target.value,
                                },
                              })
                            }
                          />
                          {errors[`productionEvidence.${name}`] && (
                            <FieldError>
                              {t(ui(errors[`productionEvidence.${name}`]))}
                            </FieldError>
                          )}
                        </Field>
                      ),
                    )}
                    <Field>
                      <FieldLabel>{t(ui('occurredOn'))} *</FieldLabel>
                      <DatePicker
                        value={draft.productionEvidence.occurredOn}
                        label={t(ui('occurredOn'))}
                        onChange={(value) =>
                          update({
                            ...draft,
                            productionEvidence: {
                              ...draft.productionEvidence,
                              occurredOn: value,
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                )}
              {!isOrder(config) && field('reason', true, isWarehouse(config))}
              {!isOrder(config) &&
                pageFields.visible('execution.document', 'notes') && (
                  <Collapsible
                    defaultOpen={Boolean(draft.notes) || undefined}
                    className='md:col-span-2'
                  >
                    <CollapsibleTrigger
                      type='button'
                      className='underline-offset-4 hover:underline w-fit cursor-pointer text-sm text-muted-foreground'
                    >
                      {t(ui('docNote'))}
                    </CollapsibleTrigger>
                    <CollapsibleContent keepMounted>
                      {field('notes', true)}
                    </CollapsibleContent>
                  </Collapsible>
                )}
            </CardContent>
          </Card>
          {config.kind === 'purchaseOrders' && (
            <Card>
              <CardHeader>
                <CardTitle>{t(ui('demandSource'))}</CardTitle>
              </CardHeader>
              <CardContent className='grid gap-4'>
                {mode === 'copy' && initial?.demandMode === 'request' && (
                  <p className='text-sm text-muted-foreground'>
                    {t(ui('copyDemandHint'))}
                  </p>
                )}
                <RadioGroup
                  value={draft.demandMode || ''}
                  onValueChange={(value) =>
                    update({
                      ...draft,
                      demandMode: value as Draft['demandMode'],
                      temporaryReason:
                        value === 'temporary' ? draft.temporaryReason : '',
                    })
                  }
                  className='grid gap-3 md:grid-cols-2'
                >
                  <Label className='flex items-start gap-2 rounded-lg border p-4'>
                    <RadioGroupItem value='request' />
                    <span>
                      <span className='block font-medium'>
                        {t(ui('demandFromRequest'))}
                      </span>
                      <span className='block text-sm text-muted-foreground'>
                        {t(ui('demandFromRequestHint'), {
                          count: draft.lines.reduce(
                            (sum, line) =>
                              sum + (line.allocations?.length ?? 0),
                            0,
                          ),
                        })}
                      </span>
                    </span>
                  </Label>
                  <Label className='flex items-start gap-2 rounded-lg border p-4'>
                    <RadioGroupItem
                      value='temporary'
                      disabled={draft.lines.some(
                        (l) => !!l.allocations?.length,
                      )}
                    />
                    <span>
                      <span className='block font-medium'>
                        {t(ui('demandTemporary'))}
                      </span>
                      <span className='block text-sm text-muted-foreground'>
                        {t(ui('demandTemporaryHint'))}
                      </span>
                    </span>
                  </Label>
                </RadioGroup>
                {errors.demandMode && (
                  <FieldError>{t(ui(errors.demandMode))}</FieldError>
                )}
                {draft.demandMode === 'request' &&
                  draft.subjectId &&
                  (() => {
                    const allocatedIds = new Set(
                      draft.lines.flatMap((line) =>
                        (line.allocations ?? []).map((a) => a.requestLineId),
                      ),
                    );
                    const poolItems = (prOptions.data?.data ?? []).filter(
                      (item) =>
                        item.remainingQuantity &&
                        item.remainingQuantity !== '0' &&
                        item.skuId &&
                        item.baseUnitId &&
                        !allocatedIds.has(item.id),
                    );
                    const importItems = (
                      selectedItems: RequestAllocationOption[],
                    ) => {
                      if (!selectedItems.length) return;
                      const nextLines = structuredClone(draft.lines);
                      let earliestNeededOn = draft.deliveryOn;
                      const supplierIds = new Set<string>();
                      for (const item of selectedItems) {
                        if (item.neededOn) {
                          const d = item.neededOn.slice(0, 10);
                          if (!earliestNeededOn || d < earliestNeededOn)
                            earliestNeededOn = d;
                        }
                        supplierIds.add(item.suggestedSupplierId ?? '');
                        const converted =
                          item.unitRuleId && item.unitId
                            ? exactSourceQuantity(
                                item.remainingQuantity,
                                item.numeratorSnapshot,
                                item.denominatorSnapshot,
                              )
                            : undefined;
                        const usePackaged = Boolean(
                          converted && item.unitRuleId && item.unitId,
                        );
                        const unitId = usePackaged
                          ? item.unitId!
                          : item.baseUnitId!;
                        const unitRuleId = usePackaged
                          ? item.unitRuleId!
                          : undefined;
                        const qty = usePackaged
                          ? converted!
                          : item.remainingQuantity;
                        const alloc = {
                          requestId: item.requestId,
                          requestLineId: item.id,
                          requestVersionId: item.requestVersionId,
                          baseQuantity: item.remainingQuantity,
                        };
                        const existing = nextLines.find(
                          (line) =>
                            line.selection?.skuId === item.skuId &&
                            line.selection?.unitId === unitId &&
                            (line.selection?.unitRuleId ?? '') ===
                              (unitRuleId ?? ''),
                        );
                        if (existing && existing.selection) {
                          existing.selection = {
                            ...existing.selection,
                            quantity:
                              mode === 'copy' &&
                              unchangedCopyQuantity(existing, baseline.lines)
                                ? qty
                                : sumDecimalStrings(
                                    existing.selection.quantity || '0',
                                    qty,
                                  ),
                          };
                          existing.allocations = [
                            ...(existing.allocations ?? []),
                            alloc,
                          ];
                        } else {
                          nextLines.push({
                            id: randomUuid(),
                            selection: {
                              kind: 'known',
                              subjectId: draft.subjectId,
                              skuId: item.skuId!,
                              unitId,
                              ...(unitRuleId ? { unitRuleId } : {}),
                              quantity: qty,
                            },
                            notes: '',
                            unitPrice: null,
                            allocations: [alloc],
                            quality: 'qualified',
                          });
                        }
                      }
                      const commonSupplier =
                        !draft.partnerId && supplierIds.size === 1
                          ? [...supplierIds][0]
                          : '';
                      update({
                        ...draft,
                        demandMode: 'request',
                        lines: nextLines,
                        ...(!draft.deliveryOn && earliestNeededOn
                          ? { deliveryOn: earliestNeededOn }
                          : {}),
                        ...(commonSupplier
                          ? { partnerId: commonSupplier }
                          : {}),
                      });
                    };
                    if (
                      prRequestKey &&
                      !poolItems.length &&
                      !prOptions.error &&
                      !prOptions.isFetching &&
                      allocatedIds.size &&
                      (!prLineKey ||
                        prLineKey
                          .split(',')
                          .every((id) => allocatedIds.has(id)))
                    )
                      return null;
                    return (
                      <div className='grid gap-2.5 rounded-lg border bg-muted/20 p-3.5'>
                        <div className='flex flex-wrap items-center justify-between gap-2'>
                          <div>
                            <div className='text-sm font-medium'>
                              {t(ui('prPoolTitle'))}
                            </div>
                            <p className='text-xs text-muted-foreground'>
                              {t(ui('prPoolHint'))}
                            </p>
                          </div>
                          {poolItems.length > 0 ? (
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              disabled={busy}
                              onClick={() => importItems(poolItems)}
                            >
                              {t(ui('prPoolImportAll'), {
                                count: poolItems.length,
                              })}
                            </Button>
                          ) : null}
                        </div>
                        {prLineKey &&
                          prOptions.data &&
                          selectedPurchaseItems(
                            prOptions.data.data,
                            prRequestIds,
                            prLineKey,
                          ).length < new Set(prLineKey.split(',')).size && (
                            <p
                              role='alert'
                              className='text-sm text-destructive'
                            >
                              {t(ui('partialSelection'))}
                            </p>
                          )}
                        {prOptions.error ? (
                          <ErrorNotice
                            error={prOptions.error}
                            retry={() => void prOptions.refetch()}
                          />
                        ) : prOptions.isLoading ? (
                          <p className='text-xs text-muted-foreground'>
                            {t(ui('loading'))}
                          </p>
                        ) : poolItems.length === 0 ? (
                          <p className='text-xs text-muted-foreground'>
                            {t(
                              ui(
                                !prRequestKey &&
                                  ((prOptions.data?.meta.total ?? 0) >
                                    poolSize ||
                                    poolPage > 1)
                                  ? 'poolPageEmpty'
                                  : 'prPoolEmpty',
                              ),
                            )}
                          </p>
                        ) : (
                          <div className='max-h-56 divide-y overflow-y-auto rounded-md border bg-card'>
                            {poolItems.map((item) => (
                              <div
                                key={item.id}
                                className='flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm'
                              >
                                <div className='min-w-0 flex-1'>
                                  <div className='flex flex-wrap items-center gap-2'>
                                    <span className='font-mono text-xs font-medium text-primary'>
                                      {item.code}
                                    </span>
                                    <span className='truncate font-medium'>
                                      {item.material?.code
                                        ? `${item.material.code} · `
                                        : ''}
                                      {item.material?.name ?? item.skuId}
                                    </span>
                                  </div>
                                  <div className='mt-0.5 text-xs text-muted-foreground tabular-nums'>
                                    {t(ui('remainingQuantity'))}:{' '}
                                    <strong className='text-foreground'>
                                      {item.remainingQuantity}
                                    </strong>{' '}
                                    {item.material?.baseUnitName ??
                                      item.material?.unitName ??
                                      ''}
                                    {item.neededOn
                                      ? ` · ${t(ui('prPoolNeededOn'))} ${item.neededOn.slice(0, 10)}`
                                      : ''}
                                  </div>
                                </div>
                                <Button
                                  type='button'
                                  size='sm'
                                  variant='secondary'
                                  disabled={busy}
                                  onClick={() => importItems([item])}
                                >
                                  {t(ui('prPoolImportOne'))}
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                        {!prRequestKey &&
                          (poolPage > 1 ||
                            (prOptions.data?.meta.total ?? 0) > poolSize) && (
                            <Pagination
                              page={poolPage}
                              total={prOptions.data?.meta.total ?? 0}
                              pageSize={poolSize}
                              busy={busy || prOptions.isFetching}
                              onPage={(page) =>
                                setPoolPosition({
                                  subjectId: draft.subjectId,
                                  page,
                                })
                              }
                            />
                          )}
                      </div>
                    );
                  })()}
                {draft.demandMode === 'temporary' &&
                  draft.lines.some(
                    (line) => (line.allocations?.length ?? 0) > 0,
                  ) && (
                    <Alert variant='destructive'>
                      <AlertDescription>
                        {t(ui('demandTemporaryConflict'))}
                      </AlertDescription>
                    </Alert>
                  )}
                {draft.demandMode === 'temporary' && (
                  <Field data-invalid={!!errors.temporaryReason}>
                    <FieldLabel htmlFor='temporaryReason'>
                      {t(ui('temporaryReason'))} *
                    </FieldLabel>
                    <Textarea
                      id='temporaryReason'
                      value={draft.temporaryReason}
                      maxLength={600}
                      placeholder={t(ui('temporaryReasonPlaceholder'))}
                      onChange={(event) =>
                        update({
                          ...draft,
                          temporaryReason: event.target.value,
                        })
                      }
                    />
                    {errors.temporaryReason && (
                      <FieldError>{t(ui(errors.temporaryReason))}</FieldError>
                    )}
                  </Field>
                )}
              </CardContent>
            </Card>
          )}
          {source.error && (
            <ErrorNotice
              error={source.error}
              retry={() => void source.refetch()}
            />
          )}
          {deal ? null : draft.kind !== 'reversal' ? (
            <LineEditor
              config={config}
              apiPath={config.api}
              pageKey={pageKey}
              draft={draft}
              onChange={update}
              initial={mode === 'new' ? undefined : initial}
              source={selectedSource}
              errors={errors}
              busy={busy || !!committed || fixedDeal}
              orderId={mode === 'edit' ? initial?.id : undefined}
            />
          ) : (
            <Alert>
              <AlertDescription>{t(ui('reverseHint'))}</AlertDescription>
            </Alert>
          )}
          {isOrder(config) && (
            <p className='text-sm text-muted-foreground'>
              {t(ui('noPriceCalculation'))}
            </p>
          )}
          {mode !== 'new' && (
            <Field data-invalid={!!errors.changeReason}>
              <FieldLabel htmlFor='changeReason'>
                {t(ui('changeReason'))} *
              </FieldLabel>
              <Textarea
                id='changeReason'
                value={changeReason}
                maxLength={3000}
                aria-invalid={!!errors.changeReason}
                onChange={(event) => {
                  setReasonOverride(event.target.value);
                  if (attempted)
                    setErrors(validateDraft(config, draft, event.target.value));
                }}
              />
              {errors.changeReason && (
                <FieldError>{t(ui(errors.changeReason))}</FieldError>
              )}
            </Field>
          )}
        </fieldset>
        {!committed && (
          <div
            className={
              isOrder(config)
                ? 'flex flex-wrap justify-end gap-2'
                : 'sticky bottom-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 shadow-sm'
            }
          >
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={close}
            >
              {t(ui('cancel'))}
            </Button>
            <Button
              type='submit'
              variant={chainAction ? 'outline' : 'default'}
              disabled={saveDisabled}
            >
              {busy && <Spinner />}
              {t(ui('save'))}
            </Button>
            {chainAction && (
              <Button
                type='button'
                disabled={saveDisabled}
                onClick={(event) => void save(event, chainAction)}
              >
                {busy && <Spinner />}
                {t(
                  ui(
                    chainAction === 'post'
                      ? 'saveAndPost'
                      : chainAction === 'start'
                        ? 'createAndStartCount'
                        : 'saveAndSubmit',
                  ),
                )}
              </Button>
            )}
          </div>
        )}
      </form>
      {guard.dialog}
      {discard.dialog}
    </>
  );
}

function ConflictValue({ label, value }: { label: string; value: unknown }) {
  const { t } = useTranslation();
  const describe = (v: unknown): string => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return t(ui(v ? 'yes' : 'no'));
    if (typeof v === 'string')
      return /^[0-9a-f]{8}-[0-9a-f-]{27}$/iu.test(v)
        ? t(ui('referenceChanged'))
        : v;
    if (typeof v === 'number') return String(v);
    if (Array.isArray(v)) return v.map(describe).join(' · ') || '—';
    return Object.entries(v as Record<string, unknown>)
      .filter(
        ([key]) =>
          ![
            'id',
            'subjectId',
            'skuId',
            'unitId',
            'unitRuleId',
            'requestId',
            'requestLineId',
            'requestVersionId',
          ].includes(key),
      )
      .map(
        ([key, val]) =>
          `${t(ui(key === 'selection' ? 'material' : key))}: ${describe(val)}`,
      )
      .join(' · ');
  };
  return (
    <div className='min-w-0 rounded-md bg-muted p-3'>
      <p className='text-xs text-muted-foreground'>{label}</p>
      <p className='mt-2 whitespace-pre-wrap break-words text-sm'>
        {describe(value)}
      </p>
    </div>
  );
}
