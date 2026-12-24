import type { InventoryRow } from './inventory.js';
import { useEffect, useRef, useState } from 'react';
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
import { useDiscard, useExecutionQuery, ui } from './hooks.js';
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
    manualPricesRef = useRef<Set<string>>(new Set()),
    autoPricesRef = useRef<Set<string>>(new Set()),
    [unpricedLines, setUnpricedLines] = useState<Record<string, boolean>>({});
  useEffect(() => {
    draftRef.current = draft;
    onChangeRef.current = onChange;
  }, [draft, onChange]);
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
      (config.kind === 'salesOrders' &&
        unitPriceWritable &&
        draft.subjectId &&
        draft.partnerId) ||
      (config.kind === 'purchaseOrders' && unitPriceWritable && draft.subjectId)
        ? `${config.kind}|${draft.subjectId}|${draft.partnerId}|${draft.occurredOn}|${draft.lines
            .map((row) => `${row.id}:${row.selection?.skuId ?? ''}`)
            .join(',')}`
        : '';

  useEffect(() => {
    if (!priceLookupKey) return;
    let cancelled = false;
    const current = draftRef.current;
    const isPurchase = config.kind === 'purchaseOrders';
    const targets = current.lines
      .filter(
        (row) =>
          Boolean(row.selection?.skuId) && !manualPricesRef.current.has(row.id),
      )
      .map((row) => ({ id: row.id, skuId: row.selection!.skuId }));
    if (!targets.length) return;
    void Promise.all(
      targets.map(async (target) => {
        try {
          const res = await api.request<{
            data: { unitPrice: string | null } | null;
          }>(
            isPurchase
              ? {
                  path: 'procurement/orders/last-price',
                  query: {
                    subjectId: current.subjectId,
                    skuId: target.skuId,
                    ...(current.partnerId
                      ? { partnerId: current.partnerId }
                      : {}),
                  },
                }
              : {
                  path: 'sales/price-lists/resolve',
                  query: {
                    subjectId: current.subjectId,
                    customerId: current.partnerId,
                    skuId: target.skuId,
                    ...(current.occurredOn ? { date: current.occurredOn } : {}),
                  },
                },
          );
          return { ...target, resolved: res.data?.unitPrice ?? null };
        } catch {
          return { ...target, resolved: undefined };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const latest = draftRef.current;
      if (
        latest.subjectId !== current.subjectId ||
        latest.partnerId !== current.partnerId ||
        latest.occurredOn !== current.occurredOn
      )
        return;
      let changed = false;
      const nextUnpriced: Record<string, boolean> = {};
      const nextLines = latest.lines.map((row) => {
        const match = results.find(
          (item) =>
            item.id === row.id && item.skuId === (row.selection?.skuId ?? ''),
        );
        if (!match || match.resolved === undefined) return row;
        if (manualPricesRef.current.has(row.id)) return row;
        if (match.resolved) {
          nextUnpriced[row.id] = false;
          if (!row.unitPrice || autoPricesRef.current.has(row.id)) {
            autoPricesRef.current.add(row.id);
            if (row.unitPrice !== match.resolved) {
              changed = true;
              return { ...row, unitPrice: match.resolved };
            }
          }
        } else {
          if (!isPurchase) {
            nextUnpriced[row.id] = true;
          }
          if (autoPricesRef.current.has(row.id) && row.unitPrice) {
            autoPricesRef.current.delete(row.id);
            changed = true;
            return { ...row, unitPrice: null };
          }
        }
        return row;
      });
      if (Object.keys(nextUnpriced).length) {
        setUnpricedLines((old) => ({ ...old, ...nextUnpriced }));
      }
      if (changed) {
        onChangeRef.current({ ...latest, lines: nextLines });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [api, config.kind, priceLookupKey]);

  const replace = (line: InputLine) => {
      const prevLine = draft.lines.find((row) => row.id === line.id);
      const prevSkuId = prevLine?.selection?.skuId ?? '';
      const nextSkuId = line.selection?.skuId ?? '';
      let nextLine = line;
      if (nextSkuId !== prevSkuId) {
        manualPricesRef.current.delete(line.id);
        if (autoPricesRef.current.has(line.id)) {
          autoPricesRef.current.delete(line.id);
          nextLine = { ...line, unitPrice: null };
        }
      }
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
                        {item.materialSnapshot.baseUnitName} ·{' '}
                        {item.materialSnapshot.unitName}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {!draft.lines.length && (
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
                              <Input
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
                            {(['up', 'down'] as const).map((direction) => (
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
                                    direction === 'up' ? 'moveUp' : 'moveDown',
                                  ),
                                  { name: label },
                                )}
                                onClick={() => {
                                  const lines = [...draft.lines],
                                    position = lines.findIndex(
                                      (row) => row.id === line.id,
                                    ),
                                    target =
                                      position + (direction === 'up' ? -1 : 1);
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
                        <Field data-invalid={!!errors[`${prefix}quantity`]}>
                          <FieldLabel htmlFor={`${prefix}quantity`}>
                            {t(ui('quantity'))} ·{' '}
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
                              {t(ui('baseQuantity'))} · {baseName} *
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
                          <ReferencePicker<AllocationOption>
                            label={t(ui('addAllocation'))}
                            queryPath={`${apiPath}/requestOptions`}
                            query={{
                              subjectId: draft.subjectId,
                              skuId: line.selection.skuId,
                              ...(orderId ? { excludeOrderId: orderId } : {}),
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
                                      requestVersionId: option.requestVersionId,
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
                              manualPricesRef.current.add(line.id);
                              autoPricesRef.current.delete(line.id);
                              setUnpricedLines((old) =>
                                old[line.id]
                                  ? { ...old, [line.id]: false }
                                  : old,
                              );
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
                          {config.kind === 'salesOrders' &&
                            unitPriceWritable &&
                            unpricedLines[line.id] &&
                            !line.unitPrice && (
                              <p className='text-xs text-muted-foreground'>
                                {t(ui('noPriceListHint'))}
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
              return (
                <div className='flex items-center justify-end gap-2 rounded-lg border bg-muted/30 px-4 py-2.5 text-sm font-medium tabular-nums'>
                  <span className='text-muted-foreground'>
                    {t(ui('orderTotal'))}:
                  </span>
                  <span>
                    {(total / 100).toLocaleString(i18n.language, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    {draft.currency}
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
  const inv = useExecutionQuery<Page<InventoryRow>>(
    'warehouse/inventory',
    { subjectId, warehouseId, skuId, page: 1, pageSize: 10 },
    Boolean(subjectId && warehouseId && skuId),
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
          {t(ui('baseQuantity'))} · {current?.material?.baseUnitName ?? ''} *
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
