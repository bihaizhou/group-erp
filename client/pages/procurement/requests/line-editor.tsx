import { useEffect, useState } from 'react';
import { ApiClientError, useApiClient } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from '@nocobase/i18n/client';
import { X } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { Field, FieldLabel, FieldError } from '#components/ui/field';
import { RequestOptionalFields } from './request-form-sections.js';
import { ui, usePurchaseQuery } from './hooks.js';
import { ErrorNotice, ReferencePicker, PurchaseSelect } from './controls.js';
import type { DemandLine, Page, Preview, Selection } from './model.js';
interface MaterialMatch {
  id: string;
  code: string;
  name: string;
  standardName?: string;
  baseUnitId: string;
  baseUnitName?: string;
}
interface Material {
  id: string;
  code: string;
  name: string;
  baseUnitId: string;
  baseUnitName?: string;
  standardName?: string;
  packages?: {
    id: string;
    unitId: string;
    unitName: string;
    name: string;
    numerator: string;
    denominator: string;
  }[];
}
export function LineEditor({
  line,
  mobile,
  index,
  preview,
  error,
  errors = {},
  busy,
  canUp,
  canDown,
  onMove,
  onChange,
  onRemove,
  onSelect,
}: {
  line: DemandLine;
  mobile: boolean;
  index: number;
  preview?: Preview;
  error?: string;
  errors?: Record<string, string>;
  saved: boolean;
  busy: boolean;
  canUp: boolean;
  canDown: boolean;
  onMove: (direction: number) => void;
  onChange: (line: DemandLine) => void;
  onRemove: () => Promise<void>;
  onSelect: () => void;
}) {
  const { t } = useTranslation(),
    api = useApiClient(),
    [delayed, setDelayed] = useState(line.selection),
    [open, setOpen] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(line.selection), 300);
    return () => clearTimeout(timer);
  }, [line.selection]);
  const result = useQuery({
    queryKey: ['purchase-line-preview', delayed],
    enabled:
      delayed.kind === 'known' &&
      !!delayed.skuId &&
      !!delayed.unitId &&
      /^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/.test(delayed.quantity) &&
      /[1-9]/.test(delayed.quantity),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      api.request<{ data: Preview }>({
        path: 'procurement/requestMaterialSelections',
        method: 'POST',
        json: delayed,
        signal,
      }),
  });
  const current =
    JSON.stringify(delayed) === JSON.stringify(line.selection)
      ? result.data?.data
      : undefined;
  const display = current ?? preview,
    s = line.selection,
    typed = s.kind === 'unknown' ? s.originalName.trim() : '',
    matches = usePurchaseQuery<Page<MaterialMatch>>(
      'requestMaterialOptions',
      { subjectId: s.subjectId, q: typed, page: 1, pageSize: 5 },
      s.kind === 'unknown' && typed.length >= 1,
    ),
    matchRows = matches.data?.data ?? [];
  const material = usePurchaseQuery<{ data: Material }>(
    `requestMaterialOptions/${s.kind === 'known' ? s.skuId : ''}`,
    { subjectId: s.subjectId },
    s.kind === 'known' && !!s.skuId,
  );
  const m = material.data?.data,
    rule = s.kind === 'known' ? (s.unitRuleId ?? 'base') : 'base';
  const validation = (name: string) =>
    errors[`line-${line.id}-${name}`] ||
    (name === 'quantity' &&
    result.error instanceof ApiClientError &&
    sameSelection() &&
    result.error.reason?.includes('QUANTITY')
      ? result.error.reason.includes('OVERFLOW')
        ? 'overflow'
        : 'precision'
      : '');
  function sameSelection() {
    return JSON.stringify(delayed) === JSON.stringify(line.selection);
  }
  const attributes = (name: string) => ({
    'aria-invalid': !!validation(name),
    'aria-describedby': validation(name)
      ? `line-${line.id}-${name}-error`
      : undefined,
  });
  const fieldError = (name: string) => {
    const error = validation(name);
    if (!error) return null;
    const field = name.replace(/^detail-/, '');
    const label =
      field === 'selection'
        ? 'selectMaterial'
        : field === 'originalSpecification'
          ? 'specification'
          : field === 'requestedUnitText'
            ? 'unknownUnit'
            : field;
    return (
      <FieldError id={`line-${line.id}-${name}-error`}>
        {t(ui(error), { field: t(ui(label)) })}
      </FieldError>
    );
  };
  const text = (
    name: 'originalName' | 'originalSpecification' | 'usage' | 'notes',
    label: string,
    multiline = false,
  ) => (
    <Field>
      <FieldLabel htmlFor={`line-${line.id}-detail-${name}`}>
        {t(ui(label))}
      </FieldLabel>
      {multiline ? (
        <Textarea
          id={`line-${line.id}-detail-${name}`}
          {...attributes(`detail-${name}`)}
          value={line[name]}
          onChange={(e) => onChange({ ...line, [name]: e.target.value })}
        />
      ) : (
        <Input
          id={`line-${line.id}-detail-${name}`}
          {...attributes(`detail-${name}`)}
          value={line[name]}
          onChange={(e) => onChange({ ...line, [name]: e.target.value })}
        />
      )}
      {fieldError(`detail-${name}`)}
    </Field>
  );
  const chooseMatch = (match: MaterialMatch) => {
    setOpen(false);
    onChange({
      ...line,
      selection: {
        kind: 'known',
        subjectId: s.subjectId,
        skuId: match.id,
        unitId: match.baseUnitId,
        quantity: s.quantity,
      },
    });
  };
  const clearMaterial = () =>
    onChange({
      ...line,
      selection: {
        kind: 'unknown',
        subjectId: s.subjectId,
        originalName: '',
        originalSpecification: '',
        requestedUnitText: '',
        quantity: s.quantity,
      },
    });
  const setUnit = (value: string) => {
    if (s.kind !== 'known') return;
    const pkg = m?.packages?.find((p) => p.id === value);
    const selection: Selection =
      value === 'base'
        ? {
            kind: 'known',
            subjectId: s.subjectId,
            skuId: s.skuId,
            unitId: m?.baseUnitId ?? s.unitId,
            quantity: s.quantity,
          }
        : {
            kind: 'known',
            subjectId: s.subjectId,
            skuId: s.skuId,
            unitId: pkg?.unitId ?? s.unitId,
            unitRuleId: value,
            quantity: s.quantity,
          };
    onChange({ ...line, selection });
  };
  const supplier = (
    <ReferencePicker
      id={`line-${line.id}-supplier`}
      error={
        errors[`line-${line.id}-supplier`]
          ? t(ui(errors[`line-${line.id}-supplier`]))
          : undefined
      }
      path='requestSupplierOptions'
      query={{ subjectId: line.selection.subjectId }}
      label={`${t(ui('lineSupplier'))} (${t(ui('optional'))})`}
      value={line.supplierId ?? ''}
      selected={
        line.supplierId
          ? {
              id: line.supplierId,
              code: '',
              name: line.supplierName ?? line.supplierId,
            }
          : null
      }
      onChange={(id, item) =>
        onChange({
          ...line,
          supplierId: id || null,
          supplierName: item?.name ?? null,
        })
      }
    />
  );
  return (
    <fieldset
      id={`purchase-line-${line.id}`}
      tabIndex={-1}
      disabled={busy}
      className='flex min-w-0 scroll-mt-4 flex-col gap-4 rounded-lg border p-4 max-md:gap-3 max-md:p-3'
    >
      <legend className='px-1 font-medium'>
        {t(ui('lineTitle'), { number: index + 1 })}
      </legend>
      <div className='flex flex-wrap items-center justify-end gap-2'>
        <Button
          type='button'
          size='sm'
          variant='outline'
          className='max-md:disabled:hidden'
          disabled={!canUp}
          onClick={() => onMove(-1)}
        >
          {t(ui('up'))}
        </Button>
        <Button
          type='button'
          size='sm'
          variant='outline'
          className='max-md:disabled:hidden'
          disabled={!canDown}
          onClick={() => onMove(1)}
        >
          {t(ui('down'))}
        </Button>
        <Button
          type='button'
          size='sm'
          variant='outline'
          onClick={() => void onRemove()}
        >
          {t(ui('removeLine'))}
        </Button>
      </div>
      <Field>
        <FieldLabel htmlFor={`line-${line.id}-materialName`}>
          {t(ui('materialName'))} *
        </FieldLabel>
        {s.kind === 'known' ? (
          <div className='flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 max-md:flex-wrap'>
            <span
              id={`line-${line.id}-materialName`}
              className='min-w-0 flex-1 break-words text-sm max-md:basis-full max-md:[overflow-wrap:anywhere]'
            >
              {display?.materialSnapshot
                ? [
                    display.materialSnapshot.code,
                    display.materialSnapshot.standardName,
                    display.materialSnapshot.name,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : m
                  ? [m.code, m.standardName, m.name].filter(Boolean).join(' · ')
                  : t(ui('noSelection'))}
            </span>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              aria-label={t(ui('clearSelection'))}
              onClick={clearMaterial}
            >
              <X />
              {t(ui('clearSelection'))}
            </Button>
            <Button
              id={`line-${line.id}-selection`}
              {...attributes('selection')}
              type='button'
              variant='ghost'
              size='sm'
              onClick={onSelect}
            >
              {t(ui('changeMaterial'))}
            </Button>
          </div>
        ) : (
          <div
            className='relative'
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget))
                setOpen(false);
            }}
          >
            <Input
              id={`line-${line.id}-materialName`}
              {...attributes('originalName')}
              autoComplete='off'
              placeholder={t(ui('materialSearch'))}
              value={s.originalName}
              onFocus={() => setOpen(true)}

              onChange={(e) =>
                onChange({
                  ...line,
                  selection: { ...s, originalName: e.target.value },
                })
              }
            />
            {open && typed.length >= 1 && (
              <div className='inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-md border bg-popover text-sm shadow-md md:absolute'>
                {matches.isLoading ? (
                  <p className='px-3 py-2 text-muted-foreground'>
                    {t(ui('loading'))}
                  </p>
                ) : matchRows.length ? (
                  <ul className='max-h-64 overflow-auto overscroll-contain py-1 max-md:max-h-44'>
                    {matchRows.map((match) => (
                      <li key={match.id}>
                        <Button
                          variant='ghost'
                          type='button'
                          className='h-auto w-full justify-start gap-2 rounded-none px-3 py-2 text-left font-normal hover:bg-muted'
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => chooseMatch(match)}
                        >
                          <span className='font-mono text-xs text-muted-foreground max-md:max-w-1/3 max-md:truncate'>
                            {match.code}
                          </span>
                          <span className='min-w-0 flex-1 truncate max-md:whitespace-normal max-md:[overflow-wrap:anywhere]'>
                            {match.standardName ?? match.name}
                          </span>
                          <span className='shrink-0 text-xs text-muted-foreground'>
                            {t(ui('useMaterialMatch'))}
                          </span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className='px-3 py-2 text-muted-foreground'>
                    {t(ui('materialNoMatch'))}
                  </p>
                )}
                <Button
                  variant='ghost'
                  type='button'
                  className='h-auto w-full rounded-none border-t border-t-border px-3 py-2 font-normal text-muted-foreground hover:bg-muted'
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onSelect}
                >
                  {t(ui('browseAllMaterials'))}
                </Button>
              </div>
            )}
          </div>
        )}
        {fieldError(s.kind === 'known' ? 'selection' : 'originalName')}
      </Field>
      {s.kind === 'known' ? (
        <>
          <div className='grid gap-3 grid-cols-1 md:grid-cols-2'>
            <Field>
              <FieldLabel htmlFor={`line-${line.id}-quantity`}>
                {t(ui('quantity'))} *
              </FieldLabel>
              <Input
                id={`line-${line.id}-quantity`}
                {...attributes('quantity')}
                inputMode='decimal'
                enterKeyHint='done'
                value={s.quantity}
                onChange={(e) =>
                  onChange({
                    ...line,
                    selection: { ...s, quantity: e.target.value },
                  })
                }
              />
              {fieldError('quantity')}
            </Field>
            <Field>
              <FieldLabel htmlFor={`line-${line.id}-unit`}>
                {t(ui('requestedUnit'))} / {t(ui('packaging'))}
              </FieldLabel>
              <PurchaseSelect
                label={t(ui('packaging'))}
                value={rule}
                items={[
                  {
                    value: 'base',
                    label: `${m?.baseUnitName ?? t(ui('baseUnit'))} · 1/1`,
                  },
                  ...(m?.packages ?? []).map((p) => ({
                    value: p.id,
                    label: `${p.name} · ${p.unitName} · ${p.numerator}/${p.denominator} ${m?.baseUnitName ?? ''}`,
                  })),
                ]}
                onChange={setUnit}
              />
            </Field>
          </div>
          <div className='flex flex-wrap gap-x-4 gap-y-1 text-sm'>
            {display ? (
              <>
                <p>
                  {t(ui('packaging'))}: {display?.numeratorSnapshot ?? '—'} /{' '}
                  {display?.denominatorSnapshot ?? '—'}
                </p>
                <p aria-live='polite'>
                  {t(ui('baseQuantity'))}:{' '}
                  {current?.baseQuantity ??
                    (preview && s.quantity === preview.requestedQuantity
                      ? preview.baseQuantity
                      : '—')}{' '}
                  {display?.materialSnapshot?.baseUnitName ?? ''}
                </p>
              </>
            ) : result.isFetching ? (
              <p role='status'>{t('listFeedback.loading')}</p>
            ) : null}
            {result.error && (
              <ErrorNotice
                error={result.error}
                retry={() => void result.refetch()}
              />
            )}
          </div>
        </>
      ) : (
        <div className='grid gap-3 grid-cols-1 md:grid-cols-2'>
          <Field className='md:col-span-2'>
            <FieldLabel htmlFor={`line-${line.id}-originalSpecification`}>
              {t(ui('specification'))} *
            </FieldLabel>
            <Textarea
              id={`line-${line.id}-originalSpecification`}
              {...attributes('originalSpecification')}
              value={s.originalSpecification}
              onChange={(e) =>
                onChange({
                  ...line,
                  selection: { ...s, originalSpecification: e.target.value },
                })
              }
            />
            {fieldError('originalSpecification')}
          </Field>
          <Field>
            <FieldLabel htmlFor={`line-${line.id}-requestedUnitText`}>
              {t(ui('unknownUnit'))} *
            </FieldLabel>
            <Input
              id={`line-${line.id}-requestedUnitText`}
              {...attributes('requestedUnitText')}
              value={s.requestedUnitText}
              onChange={(e) =>
                onChange({
                  ...line,
                  selection: { ...s, requestedUnitText: e.target.value },
                })
              }
            />
            {fieldError('requestedUnitText')}
          </Field>
          <Field>
            <FieldLabel htmlFor={`line-${line.id}-quantity`}>
              {t(ui('quantity'))} *
            </FieldLabel>
            <Input
              id={`line-${line.id}-quantity`}
              {...attributes('quantity')}
              inputMode='decimal'
              enterKeyHint='done'
              value={s.quantity}
              onChange={(e) =>
                onChange({
                  ...line,
                  selection: { ...s, quantity: e.target.value },
                })
              }
            />
            {fieldError('quantity')}
          </Field>
        </div>
      )}
      {!mobile && supplier}
      <RequestOptionalFields
        label={t(ui(mobile ? 'lineExtras' : 'lineDetails'))}
        populated={mobile && !!(line.supplierId || line.usage || line.notes)}
        invalid={
          !!(
            validation('detail-usage') ||
            validation('detail-notes') ||
            (mobile && validation('supplier'))
          )
        }
      >
        {mobile && supplier}
        {text('usage', 'lineUsage', true)}
        {text('notes', 'lineNotes', true)}
      </RequestOptionalFields>
      {error && <FieldError>{t(ui(error))}</FieldError>}
    </fieldset>
  );
}
