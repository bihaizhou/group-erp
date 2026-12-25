import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import type { InventoryRow } from './inventory.js';
import { useEffect, useRef, useState } from 'react';
import { syncPurchaseLine } from './purchase-entry.js';
import { useApiClient } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { ArrowDown, ArrowUp, Trash2, Plus } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '#components/ui/card';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { Checkbox } from '#components/ui/checkbox';
import { Field, FieldLabel, FieldError } from '#components/ui/field';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { formatStockQuantity } from '#lib/stock-quantity';
import { useDiscard, useExecutionCan, useExecutionQuery, ui } from './hooks.js';
import {
  customerPrice,
  changedSalesProduct,
  salesPriceKey,
} from './sales-entry.js';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import {
  ReferencePicker,
  StaticSelect,
  EmptyState,
  Pagination,
  ErrorNotice,
} from './controls.js';
import { MaterialLine } from './material-line.js';
import {
  isOrder,
  isWeightUnit,
  computeTaxBreakdown,
  quantityDifference,
  buildSourceInputLine,
  newLine,
  sourceLineField,
  sourceIsExhausted,
  type Draft,
  type InputLine,
  type ExecutionPage,
  type ExecutionRecord,
  type Source,
  type SourceLine,
  type Page,
  type Snapshot,
} from './model.js';
interface AllocationOption {
  id: string;
  requestId: string;
  requestVersionId: string;
  code: string;
  baseQuantity: string;
  allocatedQuantity: string;
  remainingQuantity: string;
  material: Snapshot;
}
function AllocationRow({
  apiPath,
  subjectId,
  orderId,
  line,
  allocation,
  onChange,
  onRemove,
  disabled,
}: {
  apiPath: string;
  subjectId: string;
  orderId?: string;
  line: InputLine;
  allocation: NonNullable<InputLine['allocations']>[number];
  onChange: (quantity: string) => void;
  onRemove: () => void;
  disabled: boolean;
}) {
  const { t, i18n } = useTranslation(),
    reference = useExecutionQuery<Page<AllocationOption>>(
      `${apiPath}/requestOptions`,
      {
        subjectId,
        skuId: line.selection?.skuId ?? '',
        requestLineId: allocation.requestLineId,
        page: 1,
        pageSize: 1,
        ...(orderId ? { excludeOrderId: orderId } : {}),
      },
    ),
    option = reference.data?.data[0];
  return (
    <div className='grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]'>
      <div className='min-w-0 text-sm'>
        <p className='font-medium'>{option?.code ?? t(ui('source'))}</p>
        {option && (
          <p className='mt-1 text-xs text-muted-foreground'>
            {t(ui('baseQuantity'))}:{' '}
            {formatStockQuantity(option.baseQuantity, i18n.language)} ·{' '}
            {t(ui('remainingQuantity'))}:{' '}
            {formatStockQuantity(option.remainingQuantity, i18n.language)}
          </p>
        )}
        {reference.error && (
          <ErrorNotice
            error={reference.error}
            retry={() => void reference.refetch()}
          />
        )}
      </div>
      {line.selection &&
      !line.selection.unitRuleId &&
      line.allocations?.length === 1 &&
      allocation.baseQuantity === line.selection.quantity ? (
        <p className='self-center text-sm text-muted-foreground'>
          {t(ui('allocationSync'))} ·{' '}
          {formatStockQuantity(allocation.baseQuantity, i18n.language)}
        </p>
      ) : (
        <Field>
          <FieldLabel
            htmlFor={`allocation-${line.id}-${allocation.requestLineId}`}
          >
            {t(ui('baseQuantity'))}
          </FieldLabel>
          <Input
            id={`allocation-${line.id}-${allocation.requestLineId}`}
            inputMode='decimal'
            value={allocation.baseQuantity}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      )}
      <Button
        type='button'
        variant='ghost'
        size='icon'
        disabled={disabled}
        aria-label={t(ui('removeAllocation'), {
          name: option?.code ?? t(ui('source')),
        })}
        onClick={onRemove}
      >
        <Trash2 />
      </Button>
    </div>
  );
}
function PurchasePriceSuggestion({
  draft,
  selection,
  disabled,
  onApply,
}: {
  draft: Draft;
  selection: NonNullable<InputLine['selection']>;
  disabled: boolean;
  onApply: (price: string) => void;
}) {
  const { t } = useTranslation();
  const last = useExecutionQuery<{
    data: { unitPrice: string; occurredOn: string } | null;
  }>(
    'procurement/orders/last-price',
    {
      subjectId: draft.subjectId,
      partnerId: draft.partnerId,
      currency: draft.currency,
      skuId: selection.skuId,
      unitId: selection.unitId,
      ...(selection.unitRuleId ? { unitRuleId: selection.unitRuleId } : {}),
    },
    !!selection.unitId,
  );
  const price = last.data?.data;
  if (!price || last.isFetching || last.isPlaceholderData || last.error)
    return null;
  return (
    <Button
      type='button'
      variant='outline'
      size='sm'
      className='w-fit max-w-full h-auto whitespace-normal'
      disabled={disabled}
      onClick={() => onApply(price.unitPrice)}
    >
      {t(ui('applyLastPrice'), {
        price: price.unitPrice,
        currency: draft.currency,
        date: price.occurredOn,
      })}
    </Button>
  );
}
export function LineEditor({
  config,
  apiPath,
  draft,
  onChange,
  initial,
  source,
  errors,
  busy,
  orderId,
  pageKey,
}: {
  config: ExecutionPage;
  apiPath: string;
  draft: Draft;
  onChange: (draft: Draft) => void;
  initial?: ExecutionRecord;
  source?: Source;
  errors: Record<string, string>;
  busy: boolean;
  orderId?: string;
  pageKey?: string;
}) {
  const { t, i18n } = useTranslation(),
    api = useApiClient(),
    draftRef = useRef(draft),
    onChangeRef = useRef(onChange),
    manualPricesRef = useRef(new Set<string>()),
    [unpricedLines, setUnpricedLines] = useState<Record<string, string>>({}),
    [autoPricedLines, setAutoPricedLines] = useState<Record<string, boolean>>(
      {},
    ),
    priceContextKey = `${draft.partnerId}|${draft.occurredOn}`;
  useEffect(() => {
    draftRef.current = draft;
    onChangeRef.current = onChange;
  }, [draft, onChange]);
  useEffect(() => {
    manualPricesRef.current.clear();
  }, [draft.partnerId, draft.occurredOn]);
  const pageFields = usePageFieldVisibility(pageKey ?? `${config.page}-edit`),
    unitPriceWritable = pageFields.writable(
      'execution.document.line',
      'unitPrice',
    ),
    discard = useDiscard(),
    [page, setPage] = useState(1),
    count = config.kind === 'stockCounts',
    known =
      isOrder(config) ||
      config.kind === 'stockTransfers' ||
      ['initial', 'productionReceipt', 'productionIssue', 'loss'].includes(
        draft.kind,
      ),
    pageSize = count ? 50 : 100,
    priceLookupKey =
      config.kind === 'salesOrders' && unitPriceWritable && !busy
        ? salesPriceKey(draft)
        : '';

  useEffect(() => {
    if (!priceLookupKey) return;
    const current = draftRef.current;
    let cancelled = false;
    const targets = current.lines.filter(
      (row) =>
        row.selection?.skuId &&
        !row.unitPrice &&
        !manualPricesRef.current.has(priceLookupKey + row.id),
    );
    if (!targets.length) return;
    void Promise.all(
      targets.map(async (row) => {
        const key = row.id;
        if (!row.selection?.unitId || row.selection.unitRuleId)
          return { key, price: null, message: 'salesPriceReview' };
        try {
          const result = await api.request<{
            data: { unitPrice: string | null; currency: string } | null;
          }>({
            path: 'sales/price-lists/resolve',
            query: {
              subjectId: current.subjectId,
              customerId: current.partnerId,
              skuId: row.selection.skuId,
              date: current.occurredOn,
            },
          });
          return {
            key,
            price: customerPrice(row, current.currency, result.data),
            message: 'salesPriceReview',
          };
        } catch {
          return { key, price: null, message: 'salesPriceRetry' };
        }
      }),
    ).then((results) => {
      const latest = draftRef.current;
      if (cancelled || salesPriceKey(latest) !== priceLookupKey) return;
      const hints: Record<string, string> = {};
      const autoFilled: Record<string, boolean> = {};
      let changed = false;
      const lines = latest.lines.map((row) => {
        const result = results.find((x) => x.key === row.id);
        if (
          !result ||
          row.unitPrice ||
          manualPricesRef.current.has(priceLookupKey + row.id)
        )
          return row;
        if (!result.price) {
          hints[row.id] = result.message;
          return row;
        }
        changed = true;
        autoFilled[`${latest.partnerId}|${latest.occurredOn}:${row.id}`] = true;
        return { ...row, unitPrice: result.price };
      });
      setUnpricedLines(hints);
      if (Object.keys(autoFilled).length) {
        setAutoPricedLines((old) => ({ ...old, ...autoFilled }));
      }
      if (changed) onChangeRef.current({ ...latest, lines });
    });
    return () => {
      cancelled = true;
    };
  }, [api, priceLookupKey]);

  const replace = (line: InputLine) => {
      const prev = draft.lines.find((row) => row.id === line.id);
      const salesProductChanged =
        config.kind === 'salesOrders' && changedSalesProduct(prev, line);
      if (salesProductChanged) {
        manualPricesRef.current.delete(priceLookupKey + line.id);
        setAutoPricedLines((old) => ({
          ...old,
          [`${priceContextKey}:${line.id}`]: false,
        }));
      }
      const nextLine =
        config.kind === 'purchaseOrders'
          ? syncPurchaseLine(prev, line)
          : salesProductChanged
            ? { ...line, unitPrice: null }
            : line;
      onChange({
        ...draft,
        lines: draft.lines.map((row) => (row.id === line.id ? nextLine : row)),
      });
    },
    remove = async (line: InputLine) => {
      if (
        await discard.ask(
          t(ui('removeLine')),
          t(ui('removeLineHint')),
          t(ui('removeLine')),
        )
      )
        onChange({
          ...draft,
          lines: draft.lines.filter((row) => row.id !== line.id),
        });
    },
    sourceField = sourceLineField[draft.kind],
    sourceFor = (line: InputLine) =>
      source?.lines.find(
        (row) => row.id === line[sourceField as keyof InputLine],
      ),
    snapshot = (line: InputLine) =>
      sourceFor(line)?.materialSnapshot ??
      initial?.lines.find((row) => row.id === line.id)?.materialSnapshot,
    referenceFor = (line: InputLine) => {
      const mode = sourceFor(line)?.conversionMode;
      if (mode) return mode === 'reference';
      return (
        initial?.lines.find((row) => row.id === line.id)
          ?.conversionModeSnapshot === 'reference'
      );
    },
    addSource = (value: SourceLine) => {
      const built = buildSourceInputLine(draft.kind, value);
      if (!built) return;
      onChange({
        ...draft,
        lines: [...draft.lines, built],
      });
    },
    updateField = (
      line: InputLine,
      field: keyof InputLine,
      value: string | boolean | null,
    ) => replace({ ...line, [field]: value }),
    hasBlankCountLines =
      count &&
      initial?.status === 'counting' &&
      draft.lines.some(
        (line) =>
          (line.actualQuantity === null ||
            line.actualQuantity === undefined ||
            line.actualQuantity === '') &&
          initial.lines.some((stored) => stored.id === line.id),
      ),
    fillBlankWithBaseline = () => {
      if (!initial) return;
      const byId = new Map(initial.lines.map((item) => [item.id, item]));
      onChange({
        ...draft,
        lines: draft.lines.map((line) => {
          if (
            line.actualQuantity !== null &&
            line.actualQuantity !== undefined &&
            line.actualQuantity !== ''
          )
            return line;
          const stored = byId.get(line.id);
          if (!stored || stored.baselineQuantity === undefined) return line;
          return { ...line, actualQuantity: stored.baselineQuantity };
        }),
      });
    };
  return (
    <>
      <Card>
        <CardHeader>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <CardTitle>{t(ui('lines'))}</CardTitle>
            <div className='flex flex-wrap items-center gap-2'>
              {hasBlankCountLines && (
                <Button
                  type='button'
                  variant='secondary'
                  size='sm'
                  disabled={busy}
                  onClick={fillBlankWithBaseline}
                >
                  {t(ui('fillBlankWithBaseline'))}
                </Button>
              )}
              {(known || count || draft.kind === 'qualityTransfer') &&
                draft.kind !== 'reversal' &&
                (!count || initial?.status === 'counting') && (
                  <Button
                    type='button'
                    variant='outline'
                    disabled={
                      busy ||
                      !draft.subjectId ||
                      draft.lines.length >= (count ? 10000 : 100)
                    }
                    onClick={() => {
                      const value = newLine(draft.subjectId);
                      if (count) {
                        value.actualQuantity = null;
                        value.skuId = '';
                        value.selection = undefined;
                        value.reason = '';
                      }
                      if (draft.kind === 'qualityTransfer') {
                        value.selection = undefined;
                        value.sourceBalanceId = '';
                        value.quantity = '';
                        value.targetQuality = 'qualified';
                      }
                      onChange({ ...draft, lines: [...draft.lines, value] });
                      if (count)
                        setPage(Math.ceil((draft.lines.length + 1) / pageSize));
                    }}
                  >
                    <Plus />
                    {t(ui('addLine'))}
                  </Button>
                )}
            </div>
          </div>
        </CardHeader>
        <CardContent className='grid min-w-0 gap-5'>
          {errors.lines && <FieldError>{t(ui(errors.lines))}</FieldError>}
          {source && draft.kind !== 'reversal' && (
            <fieldset className='grid gap-3 rounded-lg border bg-muted/30 p-4'>
              <legend className='px-1 text-sm font-medium'>
                {t(ui('chooseSourceLines'))}
              </legend>
              {source.lines.map((item) => {
                const selected = draft.lines.find(
                  (line) => line[sourceField as keyof InputLine] === item.id,
                );
                return (
                  <label
                    key={item.id}
                    className='flex min-w-0 items-start gap-3 text-sm'
                  >
                    <Checkbox
                      checked={!!selected}
                      disabled={
                        busy || (sourceIsExhausted([item]) && !selected)
                      }
                      onCheckedChange={(checked) => {
                        if (checked && !selected) addSource(item);
                        else if (selected) void remove(selected);
                      }}
                    />
                    <span className='min-w-0'>
                      <span className='font-medium'>
                        {item.materialSnapshot.name}
                      </span>
                      <span className='mt-1 block text-xs text-muted-foreground'>
                        {item.materialSnapshot.code} ·{' '}
                        {t(ui('remainingQuantity'))}:{' '}
                        {formatStockQuantity(
                          item.remainingQuantity,
                          i18n.language,
                        )}{' '}
                        {item.materialSnapshot.baseUnitName}
                        {item.materialSnapshot.unitName !==
                          item.materialSnapshot.baseUnitName &&
                        item.materialSnapshot.unitName
                          ? ' · ' + item.materialSnapshot.unitName
                          : ''}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {count && initial?.status === 'counting' && (
            <p className='text-sm text-muted-foreground'>
              {t(ui('countDelta'))}
            </p>
          )}
          {!draft.lines.length && !source && !count && !isOrder(config) ? (
            <p className='rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground'>
              {t(
                ui(
                  known || draft.kind === 'qualityTransfer'
                    ? 'manualLines'
                    : 'scanSource',
                ),
              )}
            </p>
          ) : (
            !draft.lines.length && (
              <EmptyState
                type={
                  count
                    ? 'noCount'
                    : !source
                      ? 'noLines'
                      : sourceIsExhausted(source.lines)
                        ? 'noRemaining'
                        : 'noSelection'
                }
              />
            )
          )}
          {count && draft.lines.length > 0 && (
            <div className='overflow-x-auto rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t(ui('material'))}</TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('quality'))}
                    </TableHead>
                    <TableHead className='whitespace-nowrap text-right'>
                      {t(ui('baselineQuantity'))}
                    </TableHead>
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('countedQuantity'))}
                    </TableHead>
                    <TableHead className='whitespace-nowrap text-right'>
                      {t(ui('difference'))}
                    </TableHead>
                    <TableHead>{t(ui('differenceReason'))}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {draft.lines
                    .slice((page - 1) * pageSize, page * pageSize)
                    .map((line, index) => {
                      const prefix = `line-${line.id}-`,
                        stored = initial?.lines.find(
                          (row) => row.id === line.id,
                        ),
                        baselineQty = stored?.baselineQuantity ?? '0',
                        diff = quantityDifference(
                          line.actualQuantity,
                          baselineQty,
                        ),
                        unitName = stored?.materialSnapshot.baseUnitName ?? '',
                        label =
                          stored?.materialSnapshot.name ??
                          t(ui('lineNumber'), {
                            number: (page - 1) * pageSize + index + 1,
                          });
                      return (
                        <TableRow key={line.id}>
                          <TableCell className='min-w-48 align-top'>
                            {stored ? (
                              <div>
                                <p className='font-medium'>
                                  {stored.materialSnapshot.name}
                                </p>
                                <p className='font-mono text-xs text-muted-foreground'>
                                  {stored.materialSnapshot.code}
                                </p>
                              </div>
                            ) : (
                              <MaterialLine
                                apiPath={apiPath}
                                subjectId={draft.subjectId}
                                line={line}
                                onChange={replace}
                                count
                                errors={errors}
                                disabled={busy}
                              />
                            )}
                          </TableCell>
                          <TableCell className='whitespace-nowrap align-top'>
                            {stored ? (
                              <span className='text-sm'>
                                {t(
                                  ui(
                                    `qualities.${line.quality ?? 'qualified'}`,
                                  ),
                                )}
                              </span>
                            ) : (
                              <div className='w-28'>
                                <StaticSelect
                                  label={t(ui('quality'))}
                                  value={line.quality ?? 'qualified'}
                                  items={[
                                    'qualified',
                                    'inspection',
                                    'frozen',
                                  ].map((value) => ({
                                    value,
                                    label: t(ui(`qualities.${value}`)),
                                  }))}
                                  disabled={busy}
                                  onChange={(value) =>
                                    updateField(line, 'quality', value)
                                  }
                                />
                              </div>
                            )}
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-right align-top tabular-nums'>
                            {formatStockQuantity(baselineQty, i18n.language)}{' '}
                            {unitName}
                          </TableCell>
                          <TableCell className='align-top'>
                            <div className='flex items-center gap-1.5'>
                              <Input
                                id={`${prefix}quantity`}
                                aria-label={`${label} · ${t(ui('countedQuantity'))}`}
                                inputMode='decimal'
                                className='w-28 tabular-nums'
                                value={line.actualQuantity ?? ''}
                                disabled={busy}
                                aria-invalid={!!errors[`${prefix}quantity`]}
                                onChange={(event) =>
                                  updateField(
                                    line,
                                    'actualQuantity',
                                    event.target.value || null,
                                  )
                                }
                              />
                              {stored && (
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  className='shrink-0'
                                  disabled={busy}
                                  onClick={() =>
                                    updateField(
                                      line,
                                      'actualQuantity',
                                      baselineQty,
                                    )
                                  }
                                >
                                  {t(ui('matchBaseline'))}
                                </Button>
                              )}
                            </div>
                            {errors[`${prefix}quantity`] && (
                              <FieldError className='mt-1'>
                                {t(ui(errors[`${prefix}quantity`]))}
                              </FieldError>
                            )}
                          </TableCell>
                          <TableCell
                            className={`whitespace-nowrap text-right align-top tabular-nums ${
                              diff && diff !== '0'
                                ? diff.startsWith('-')
                                  ? 'font-medium text-destructive'
                                  : 'font-medium text-primary'
                                : 'text-muted-foreground'
                            }`}
                          >
                            {diff !== undefined
                              ? `${diff !== '0' && !diff.startsWith('-') ? '+' : ''}${formatStockQuantity(diff, i18n.language)} ${unitName}`
                              : '—'}
                          </TableCell>
                          <TableCell className='min-w-44 align-top'>
                            <div className='flex items-center gap-1.5'>
                              {(diff !== undefined && diff !== '0') ||
                              line.reason ||
                              errors[`${prefix}reason`] ? (
                                <Input
                                  aria-invalid={!!errors[`${prefix}reason`]}
                                  id={`${prefix}reason`}
                                  aria-label={`${label} · ${t(ui('differenceReason'))}`}
                                  maxLength={3000}
                                  value={line.reason ?? ''}
                                  disabled={busy}
                                  onChange={(event) =>
                                    updateField(
                                      line,
                                      'reason',
                                      event.target.value,
                                    )
                                  }
                                />
                              ) : (
                                <span className='text-muted-foreground'>—</span>
                              )}
                              {!stored && (
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  disabled={busy}
                                  aria-label={t(ui('removeNamedLine'), {
                                    name: label,
                                  })}
                                  onClick={() => void remove(line)}
                                >
                                  <Trash2 />
                                </Button>
                              )}
                            </div>
                            {errors[`${prefix}reason`] && (
                              <FieldError>
                                {t(ui(errors[`${prefix}reason`]))}
                              </FieldError>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                </TableBody>
              </Table>
            </div>
          )}
          {!count &&
            draft.lines
              .slice((page - 1) * pageSize, page * pageSize)
              .map((line, index) => {
                const prefix = `line-${line.id}-`,
                  stored = initial?.lines.find((row) => row.id === line.id),
                  material = snapshot(line),
                  reference = referenceFor(line),
                  baseName =
                    sourceFor(line)?.materialSnapshot.baseUnitName ??
                    stored?.materialSnapshot.baseUnitName ??
                    t(ui('baseUnit')),
                  weigh =
                    draft.kind === 'salesShipment' &&
                    isWeightUnit(
                      reference ? baseName : (material?.unitName ?? baseName),
                    ),
                  countedReceipt =
                    reference &&
                    (draft.kind === 'purchaseReceipt' ||
                      draft.kind === 'salesShipment'),
                  baseReturn =
                    reference &&
                    ['purchaseReturn', 'salesReturn', 'issueReturn'].includes(
                      draft.kind,
                    ),
                  label =
                    material?.name ??
                    t(ui('lineNumber'), {
                      number: (page - 1) * pageSize + index + 1,
                    }),
                  quantity = line.selection?.quantity ?? line.quantity ?? '';
                return (
                  <section
                    key={line.id}
                    className='grid min-w-0 gap-4 rounded-lg border p-4 sm:p-5'
                    aria-label={label}
                  >
                    <div className='flex items-start justify-between gap-3'>
                      <h3 className='min-w-0 break-words text-sm font-medium'>
                        {t(ui('lineNumber'), {
                          number: (page - 1) * pageSize + index + 1,
                        })}
                        {material?.name ? ` · ${material.name}` : ''}
                      </h3>
                      <div className='flex shrink-0 gap-1'>
                        {!count && (
                          <>
                            {draft.lines.length > 1 &&
                              (['up', 'down'] as const).map((direction) => (
                                <Button
                                  key={direction}
                                  type='button'
                                  variant='ghost'
                                  size='icon'
                                  disabled={
                                    busy ||
                                    (direction === 'up' && index === 0) ||
                                    (direction === 'down' &&
                                      index === draft.lines.length - 1)
                                  }
                                  aria-label={t(
                                    ui(
                                      direction === 'up'
                                        ? 'moveUp'
                                        : 'moveDown',
                                    ),
                                    { name: label },
                                  )}
                                  onClick={() => {
                                    const lines = [...draft.lines],
                                      position = lines.findIndex(
                                        (row) => row.id === line.id,
                                      ),
                                      target =
                                        position +
                                        (direction === 'up' ? -1 : 1);
                                    [lines[position], lines[target]] = [
                                      lines[target],
                                      lines[position],
                                    ];
                                    onChange({ ...draft, lines });
                                  }}
                                >
                                  {direction === 'up' ? (
                                    <ArrowUp />
                                  ) : (
                                    <ArrowDown />
                                  )}
                                </Button>
                              ))}
                          </>
                        )}
                        {(!count || !stored) && (
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon'
                            disabled={busy}
                            aria-label={t(ui('removeNamedLine'), {
                              name: label,
                            })}
                            onClick={() => void remove(line)}
                          >
                            <Trash2 />
                          </Button>
                        )}
                      </div>
                    </div>
                    {known ? (
                      <MaterialLine
                        compact={
                          config.kind === 'purchaseOrders' ||
                          config.kind === 'inbounds' ||
                          config.kind === 'outbounds'
                        }
                        apiPath={apiPath}
                        subjectId={draft.subjectId}
                        line={line}
                        onChange={replace}
                        snapshot={material}
                        errors={errors}
                        disabled={busy}
                      />
                    ) : draft.kind === 'qualityTransfer' ? (
                      <QualityLine
                        draft={draft}
                        line={line}
                        disabled={busy}
                        onChange={replace}
                        error={errors[`${prefix}quantity`]}
                      />
                    ) : (
                      <>
                        <p className='text-sm text-muted-foreground'>
                          {material?.code ?? '—'} · {material?.unitName ?? '—'}
                          {reference ? ` / ${baseName}` : ''}
                        </p>
                        {weigh && (
                          <p className='text-xs text-muted-foreground'>
                            {t(ui('market.weightHint'))}
                          </p>
                        )}
                        <Field data-invalid={!!errors[`${prefix}quantity`]}>
                          <FieldLabel htmlFor={`${prefix}quantity`}>
                            {t(
                              ui(
                                weigh && !reference
                                  ? 'market.netWeight'
                                  : 'quantity',
                              ),
                            )}{' '}
                            ·{' '}
                            {baseReturn
                              ? baseName
                              : (material?.unitName ?? t(ui('unit')))}{' '}
                            *
                          </FieldLabel>
                          <Input
                            id={`${prefix}quantity`}
                            inputMode='decimal'
                            value={quantity}
                            disabled={busy}
                            aria-invalid={!!errors[`${prefix}quantity`]}
                            onChange={(event) =>
                              updateField(line, 'quantity', event.target.value)
                            }
                          />
                          {errors[`${prefix}quantity`] ? (
                            <FieldError>
                              {t(ui(errors[`${prefix}quantity`]))}
                            </FieldError>
                          ) : (
                            baseReturn && (
                              <p className='text-xs text-muted-foreground'>
                                {t(ui('returnReferenceHint'), {
                                  unit: baseName,
                                })}
                              </p>
                            )
                          )}
                        </Field>
                        {countedReceipt && (
                          <Field
                            data-invalid={!!errors[`${prefix}baseQuantity`]}
                          >
                            <FieldLabel htmlFor={`${prefix}baseQuantity`}>
                              {t(
                                ui(weigh ? 'market.netWeight' : 'baseQuantity'),
                              )}{' '}
                              · {baseName} *
                            </FieldLabel>
                            <Input
                              id={`${prefix}baseQuantity`}
                              inputMode='decimal'
                              value={line.baseQuantity ?? ''}
                              disabled={busy}
                              aria-invalid={!!errors[`${prefix}baseQuantity`]}
                              onChange={(event) =>
                                updateField(
                                  line,
                                  'baseQuantity',
                                  event.target.value,
                                )
                              }
                            />
                            {errors[`${prefix}baseQuantity`] ? (
                              <FieldError>
                                {t(ui(errors[`${prefix}baseQuantity`]))}
                              </FieldError>
                            ) : (
                              <p className='text-xs text-muted-foreground'>
                                {t(ui('receiptReferenceHint'), {
                                  unit: baseName,
                                  measured: material?.unitName ?? '',
                                  variance:
                                    sourceFor(line)?.variancePercent ?? '3',
                                })}
                              </p>
                            )}
                          </Field>
                        )}
                      </>
                    )}
                    {config.kind === 'purchaseOrders' &&
                      draft.demandMode === 'request' &&
                      line.selection?.skuId && (
                        <div
                          id={`${prefix}allocations`}
                          tabIndex={-1}
                          className='grid gap-3 rounded-lg border p-4'
                        >
                          <p className='text-sm font-medium'>
                            {t(ui('allocations'))}
                          </p>
                          {line.allocations?.map((allocation) => (
                            <AllocationRow
                              key={allocation.requestLineId}
                              apiPath={apiPath}
                              subjectId={draft.subjectId}
                              orderId={orderId}
                              line={line}
                              allocation={allocation}
                              disabled={busy}
                              onChange={(value) =>
                                replace({
                                  ...line,
                                  allocations: line.allocations?.map((item) =>
                                    item.requestLineId ===
                                    allocation.requestLineId
                                      ? { ...item, baseQuantity: value }
                                      : item,
                                  ),
                                })
                              }
                              onRemove={() =>
                                replace({
                                  ...line,
                                  allocations: line.allocations?.filter(
                                    (item) =>
                                      item.requestLineId !==
                                      allocation.requestLineId,
                                  ),
                                })
                              }
                            />
                          ))}
                          <Collapsible
                            key={line.allocations?.length ? 'more' : 'first'}
                            defaultOpen={!line.allocations?.length}
                          >
                            <CollapsibleTrigger
                              type='button'
                              className='text-sm text-primary underline-offset-4 hover:underline'
                            >
                              {t(ui('moreAllocation'))}
                            </CollapsibleTrigger>
                            <CollapsibleContent className='pt-2'>
                              <ReferencePicker<AllocationOption>
                                label={t(ui('addAllocation'))}
                                queryPath={`${apiPath}/requestOptions`}
                                query={{
                                  subjectId: draft.subjectId,
                                  skuId: line.selection.skuId,
                                  ...(orderId
                                    ? { excludeOrderId: orderId }
                                    : {}),
                                }}
                                value=''
                                disabled={busy}
                                isOptionDisabled={(option) =>
                                  option.remainingQuantity === '0' ||
                                  !!line.allocations?.some(
                                    (item) => item.requestLineId === option.id,
                                  )
                                }
                                renderOption={(option) => (
                                  <span>
                                    {option.code} · {option.material.name}
                                    <span className='block text-xs text-muted-foreground'>
                                      {t(ui('remainingQuantity'))}:{' '}
                                      {formatStockQuantity(
                                        option.remainingQuantity,
                                        i18n.language,
                                      )}
                                    </span>
                                  </span>
                                )}
                                onChange={(_id, option) => {
                                  if (option)
                                    replace({
                                      ...line,
                                      allocations: [
                                        ...(line.allocations ?? []),
                                        {
                                          requestId: option.requestId,
                                          requestLineId: option.id,
                                          requestVersionId:
                                            option.requestVersionId,
                                          baseQuantity:
                                            option.remainingQuantity &&
                                            option.remainingQuantity !== '0'
                                              ? option.remainingQuantity
                                              : '',
                                        },
                                      ],
                                    });
                                }}
                              />
                            </CollapsibleContent>
                          </Collapsible>
                        </div>
                      )}
                    <div className='grid gap-4 sm:grid-cols-2'>
                      {isOrder(config) && (
                        <Field data-invalid={!!errors[`${prefix}unitPrice`]}>
                          <FieldLabel htmlFor={`${prefix}unitPrice`}>
                            {t(ui('unitPrice'))}
                          </FieldLabel>
                          <Input
                            id={`${prefix}unitPrice`}
                            inputMode='decimal'
                            value={line.unitPrice ?? ''}
                            disabled={busy || !unitPriceWritable}
                            aria-invalid={!!errors[`${prefix}unitPrice`]}
                            onChange={(event) => {
                              manualPricesRef.current.add(
                                priceLookupKey + line.id,
                              );
                              setUnpricedLines((old) => ({
                                ...old,
                                [line.id]: '',
                              }));
                              setAutoPricedLines((old) => ({
                                ...old,
                                [`${priceContextKey}:${line.id}`]: false,
                              }));
                              updateField(
                                line,
                                'unitPrice',
                                event.target.value || null,
                              );
                            }}
                          />
                          {errors[`${prefix}unitPrice`] && (
                            <FieldError>
                              {t(ui(errors[`${prefix}unitPrice`]))}
                            </FieldError>
                          )}
                          {config.kind === 'purchaseOrders' &&
                            line.selection?.skuId &&
                            draft.partnerId &&
                            /^[A-Z]{3}$/u.test(draft.currency) &&
                            unitPriceWritable &&
                            !line.unitPrice && (
                              <PurchasePriceSuggestion
                                draft={draft}
                                selection={line.selection}
                                disabled={busy}
                                onApply={(price) =>
                                  updateField(line, 'unitPrice', price)
                                }
                              />
                            )}
                          {config.kind === 'salesOrders' &&
                            unitPriceWritable &&
                            autoPricedLines[`${priceContextKey}:${line.id}`] &&
                            !!line.unitPrice && (
                              <p className='text-xs text-emerald-700 dark:text-emerald-400'>
                                {t(ui('salesPriceAutoFilled'))}
                              </p>
                            )}
                          {config.kind === 'salesOrders' &&
                            unitPriceWritable &&
                            unpricedLines[line.id] &&
                            !line.unitPrice && (
                              <p className='text-xs text-muted-foreground'>
                                {t(ui(unpricedLines[line.id]))}
                              </p>
                            )}
                          {config.kind === 'salesOrders' &&
                          draft.subjectId &&
                          draft.warehouseId &&
                          line.selection?.skuId ? (
                            <SalesLineStockHint
                              subjectId={draft.subjectId}
                              warehouseId={draft.warehouseId}
                              skuId={line.selection.skuId}
                            />
                          ) : null}
                          {(() => {
                            const qty = Number(
                              line.selection?.quantity ?? line.quantity ?? '',
                            );
                            const price = Number(line.unitPrice ?? '');
                            if (
                              !line.unitPrice ||
                              !Number.isFinite(qty) ||
                              !Number.isFinite(price) ||
                              qty <= 0 ||
                              price < 0
                            )
                              return null;
                            const subtotal =
                              Math.round(qty * price * 100) / 100;
                            return (
                              <p className='text-xs text-muted-foreground tabular-nums'>
                                {t(ui('amount'))}: {subtotal.toLocaleString()}{' '}
                                {draft.currency}
                              </p>
                            );
                          })()}
                        </Field>
                      )}
                      {!isOrder(config) &&
                        !count &&
                        config.kind !== 'stockTransfers' &&
                        draft.kind === 'initial' && (
                          <Field data-invalid={!!errors[`${prefix}unitPrice`]}>
                            <FieldLabel htmlFor={`${prefix}unitPrice`}>
                              {t(ui('openingUnitPrice'))}
                            </FieldLabel>
                            <Input
                              id={`${prefix}unitPrice`}
                              inputMode='decimal'
                              value={line.unitPrice ?? ''}
                              disabled={busy || !unitPriceWritable}
                              aria-invalid={!!errors[`${prefix}unitPrice`]}
                              onChange={(event) =>
                                updateField(
                                  line,
                                  'unitPrice',
                                  event.target.value || null,
                                )
                              }
                            />
                            {errors[`${prefix}unitPrice`] && (
                              <FieldError>
                                {t(ui(errors[`${prefix}unitPrice`]))}
                              </FieldError>
                            )}
                            {(() => {
                              const qty = Number(
                                line.selection?.quantity ?? line.quantity ?? '',
                              );
                              const price = Number(line.unitPrice ?? '');
                              if (
                                !line.unitPrice ||
                                !Number.isFinite(qty) ||
                                !Number.isFinite(price) ||
                                qty <= 0 ||
                                price < 0
                              )
                                return null;
                              const subtotal =
                                Math.round(qty * price * 100) / 100;
                              return (
                                <p className='text-xs text-muted-foreground tabular-nums'>
                                  {t(ui('amount'))}:{' '}
                                  {subtotal.toLocaleString(i18n.language, {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}{' '}
                                  CNY
                                </p>
                              );
                            })()}
                          </Field>
                        )}
                      {!isOrder(config) &&
                        !count &&
                        config.kind !== 'stockTransfers' &&
                        [
                          'initial',
                          'loss',
                          'productionReceipt',
                          'productionIssue',
                          'purchaseReceipt',
                          'purchaseReturn',
                          'issueReturn',
                        ].includes(draft.kind) && (
                          <Field>
                            <FieldLabel>{t(ui('quality'))}</FieldLabel>
                            <StaticSelect
                              label={t(ui('quality'))}
                              value={line.quality ?? 'qualified'}
                              disabled={busy}
                              items={(draft.kind === 'purchaseReceipt' ||
                              draft.kind === 'productionReceipt'
                                ? ['qualified', 'inspection']
                                : ['productionIssue'].includes(draft.kind)
                                  ? ['qualified']
                                  : ['qualified', 'inspection', 'frozen']
                              ).map((value) => ({
                                value,
                                label: t(ui(`qualities.${value}`)),
                              }))}
                              onChange={(value) =>
                                updateField(line, 'quality', value)
                              }
                            />
                          </Field>
                        )}{' '}
                      {config.kind !== 'stockTransfers' &&
                        draft.kind === 'purchaseReceipt' &&
                        !count &&
                        !countedReceipt &&
                        !isOrder(config) && (
                          <Field>
                            <FieldLabel htmlFor={`${prefix}rejectedQuantity`}>
                              {t(ui('rejectedQuantity'))}
                            </FieldLabel>
                            <Input
                              id={`${prefix}rejectedQuantity`}
                              inputMode='decimal'
                              value={line.rejectedQuantity ?? '0'}
                              disabled={busy}
                              onChange={(event) =>
                                updateField(
                                  line,
                                  'rejectedQuantity',
                                  event.target.value,
                                )
                              }
                            />
                          </Field>
                        )}
                      {['issueReturn', 'salesReturn'].includes(draft.kind) &&
                        !isOrder(config) && (
                          <Field data-invalid={!!errors[`${prefix}condition`]}>
                            <FieldLabel htmlFor={`${prefix}condition`}>
                              {t(ui('condition'))} *
                            </FieldLabel>
                            <Textarea
                              id={`${prefix}condition`}
                              maxLength={3000}
                              value={line.condition ?? ''}
                              disabled={busy}
                              aria-invalid={!!errors[`${prefix}condition`]}
                              onChange={(event) =>
                                updateField(
                                  line,
                                  'condition',
                                  event.target.value,
                                )
                              }
                            />
                            {errors[`${prefix}condition`] && (
                              <FieldError>
                                {t(ui(errors[`${prefix}condition`]))}
                              </FieldError>
                            )}
                          </Field>
                        )}
                      {draft.kind === 'purchaseReturn' && !isOrder(config) && (
                        <label className='flex items-center gap-2 text-sm'>
                          <Checkbox
                            checked={!!line.replenishmentRequested}
                            disabled={busy}
                            onCheckedChange={(value) =>
                              updateField(
                                line,
                                'replenishmentRequested',
                                value === true,
                              )
                            }
                          />
                          {t(ui('replenishmentRequested'))}
                        </label>
                      )}
                      {config.kind === 'salesOrders' ? (
                        <Field className='sm:col-span-2'>
                          <FieldLabel htmlFor={`${prefix}notes`}>
                            {t(ui('notes'))}
                          </FieldLabel>
                          <Input
                            id={`${prefix}notes`}
                            value={line.notes}
                            maxLength={6000}
                            disabled={busy}
                            onChange={(event) =>
                              updateField(line, 'notes', event.target.value)
                            }
                          />
                        </Field>
                      ) : (
                        <Collapsible
                          className='sm:col-span-2'
                          defaultOpen={Boolean(line.notes) || undefined}
                        >
                          <CollapsibleTrigger
                            type='button'
                            className='underline-offset-4 hover:underline w-fit cursor-pointer text-sm text-muted-foreground'
                          >
                            {t(ui('lineNote'))}
                          </CollapsibleTrigger>
                          <CollapsibleContent keepMounted>
                            <Input
                              id={`${prefix}notes`}
                              aria-label={t(ui('lineNote'))}
                              value={line.notes}
                              maxLength={6000}
                              disabled={busy}
                              onChange={(event) =>
                                updateField(line, 'notes', event.target.value)
                              }
                            />
                          </CollapsibleContent>
                        </Collapsible>
                      )}
                    </div>
                  </section>
                );
              })}
          {count && draft.lines.length > pageSize && (
            <Pagination
              page={page}
              pageSize={pageSize}
              total={draft.lines.length}
              busy={busy}
              onPage={setPage}
            />
          )}
          {isOrder(config) &&
            draft.lines.length > 0 &&
            (() => {
              const total = draft.lines.reduce((acc, row) => {
                const qty = Number(
                  row.selection?.quantity ?? row.quantity ?? '',
                );
                const price = Number(row.unitPrice ?? '');
                if (
                  !row.unitPrice ||
                  !Number.isFinite(qty) ||
                  !Number.isFinite(price) ||
                  qty <= 0 ||
                  price < 0
                )
                  return acc;
                return acc + Math.round(qty * price * 100);
              }, 0);
              if (total <= 0) return null;
              const totalYuan = total / 100;
              const taxInfo =
                config.kind === 'purchaseOrders' && draft.taxRate.trim() !== ''
                  ? computeTaxBreakdown(totalYuan, draft.taxRate.trim())
                  : null;
              const fmt = (n: number) =>
                n.toLocaleString(i18n.language, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                });
              return (
                <div className='flex flex-wrap items-center justify-end gap-x-5 gap-y-1.5 rounded-lg border bg-muted/30 px-4 py-2.5 text-sm font-medium tabular-nums'>
                  {taxInfo ? (
                    <>
                      <span className='text-xs font-normal text-muted-foreground'>
                        {t(ui('taxRate'))}: {taxInfo.rate}%
                      </span>
                      <span className='text-xs font-normal text-muted-foreground'>
                        {t(ui('taxExclusiveAmount'))}: {fmt(taxInfo.net)}{' '}
                        {draft.currency}
                      </span>
                      <span className='text-xs font-normal text-muted-foreground'>
                        {t(ui('taxAmount'))}: {fmt(taxInfo.tax)}{' '}
                        {draft.currency}
                      </span>
                    </>
                  ) : null}
                  <span>
                    <span className='mr-2 text-muted-foreground'>
                      {t(ui(taxInfo ? 'taxInclusiveTotal' : 'orderTotal'))}:
                    </span>
                    {fmt(totalYuan)} {draft.currency}
                  </span>
                </div>
              );
            })()}
          {!isOrder(config) &&
            draft.kind === 'initial' &&
            draft.lines.length > 0 &&
            (() => {
              const total = draft.lines.reduce((acc, row) => {
                const qty = Number(
                  row.selection?.quantity ?? row.quantity ?? '',
                );
                const price = Number(row.unitPrice ?? '');
                if (
                  !row.unitPrice ||
                  !Number.isFinite(qty) ||
                  !Number.isFinite(price) ||
                  qty <= 0 ||
                  price < 0
                )
                  return acc;
                return acc + Math.round(qty * price * 100);
              }, 0);
              if (total <= 0) return null;
              return (
                <div className='flex items-center justify-end gap-2 rounded-lg border bg-muted/30 px-4 py-2.5 text-sm font-medium tabular-nums'>
                  <span className='text-muted-foreground'>
                    {t(ui('openingTotal'))}:
                  </span>
                  <span>
                    {(total / 100).toLocaleString(i18n.language, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    CNY
                  </span>
                </div>
              );
            })()}
        </CardContent>
      </Card>
      {discard.dialog}
    </>
  );
}

function SalesLineStockHint({
  subjectId,
  warehouseId,
  skuId,
}: {
  subjectId: string;
  warehouseId: string;
  skuId: string;
}) {
  const { t, i18n } = useTranslation();
  const read = useExecutionCan('warehouse.inventory', 'read');
  const inv = useExecutionQuery<Page<InventoryRow>>(
    'warehouse/inventory',
    { subjectId, warehouseId, skuId, page: 1, pageSize: 10 },
    read.can && Boolean(subjectId && warehouseId && skuId),
  );
  if (inv.isPending || inv.error) return null;
  const rows = inv.data?.data ?? [];
  const totalAvailable = rows.reduce((sum, r) => {
    const val = Number(r.available ?? r.quantity ?? 0);
    return Number.isFinite(val) ? sum + val : sum;
  }, 0);
  const unit = rows[0]?.material?.baseUnitName ?? '';
  return (
    <p className='text-xs text-muted-foreground tabular-nums'>
      {t(ui('availableStock'))}:{' '}
      <strong className='text-foreground'>
        {formatStockQuantity(String(totalAvailable), i18n.language)} {unit}
      </strong>
    </p>
  );
}

function QualityLine({
  draft,
  line,
  disabled,
  onChange,
  error,
}: {
  draft: Draft;
  line: InputLine;
  disabled: boolean;
  onChange: (line: InputLine) => void;
  error?: string;
}) {
  const { t, i18n } = useTranslation(),
    balance = useExecutionQuery<{ data: InventoryRow }>(
      `warehouse/inventory/balances/${line.sourceBalanceId}`,
      {},
      !!line.sourceBalanceId,
    ),
    current = balance.data?.data;
  return (
    <div className='grid gap-4'>
      <ReferencePicker<InventoryRow>
        label={t(ui('sourceBalance'))}
        queryPath='warehouse/inventory'
        query={{ subjectId: draft.subjectId, warehouseId: draft.warehouseId }}
        value={line.sourceBalanceId ?? ''}
        selected={current}
        disabled={disabled || !draft.warehouseId}
        selectedLabel={(value) =>
          `${value.material?.code ?? ''} · ${value.material?.name ?? ''} · ${t(ui(`qualities.${value.quality}`))}`
        }
        isOptionDisabled={(value) =>
          value.quantity === '0' || !!value.transferId
        }
        renderOption={(value) => (
          <span>
            {value.material?.code} · {value.material?.name}
            <span className='mt-1 block text-xs text-muted-foreground'>
              {t(ui(`qualities.${value.quality}`))} ·{' '}
              {formatStockQuantity(value.quantity, i18n.language)}{' '}
              {value.material?.baseUnitName}
            </span>
          </span>
        )}
        onChange={(id, item) =>
          onChange({
            ...line,
            sourceBalanceId: id,
            quality: item?.quality as InputLine['quality'],
            quantity: '',
            targetQuality:
              item?.quality === 'qualified' ? 'inspection' : 'qualified',
          })
        }
      />
      {balance.error && (
        <ErrorNotice
          error={balance.error}
          retry={() => void balance.refetch()}
        />
      )}
      <Field data-invalid={!!error}>
        <FieldLabel htmlFor={`line-${line.id}-quantity`}>
          {t(ui('baseQuantity'))}
          {current?.material?.baseUnitName
            ? ' · ' + current.material.baseUnitName
            : ''}{' '}
          *
        </FieldLabel>
        <Input
          id={`line-${line.id}-quantity`}
          inputMode='decimal'
          value={line.quantity ?? ''}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...line, quantity: event.target.value })
          }
        />
        {error && <FieldError>{t(ui(error))}</FieldError>}
      </Field>
      <Field>
        <FieldLabel>{t(ui('targetQuality'))} *</FieldLabel>
        <StaticSelect
          label={t(ui('targetQuality'))}
          value={line.targetQuality ?? ''}
          disabled={disabled || !current}
          items={['qualified', 'inspection', 'frozen']
            .filter((value) => value !== current?.quality)
            .map((value) => ({ value, label: t(ui(`qualities.${value}`)) }))}
          onChange={(value) =>
            onChange({
              ...line,
              targetQuality: value as InputLine['targetQuality'],
            })
          }
        />
      </Field>
    </div>
  );
}
