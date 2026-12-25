import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '#hooks/use-debounced-value';
import { PurchaseReferenceNotice } from '#components/purchase-reference-notice';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import {
  ApiClientError,
  useApiClient,
  useToaster,
  useNavigationGuard,
} from '@nocobase/app-client';
import { useLocation, useNavigate, useParams } from 'react-router';
import { RouteDialog } from '#components/route-dialog';
import { Button } from '#components/ui/button';
import { Textarea } from '#components/ui/textarea';
import { Input } from '#components/ui/input';
import { Checkbox } from '#components/ui/checkbox';
import { randomId } from '#lib/random-id';
import {
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
} from '#components/ui/field';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from '#components/ui/alert-dialog';
import { kindFromPath, actionPermission, text, type Row } from './model.js';
import {
  useMaterialRecord,
  useMaterialCan,
  useMaterialRefresh,
} from './hooks.js';
import { Loading, ErrorNotice, MaterialSelect } from './controls.js';
export default function MaterialAction() {
  const location = useLocation(),
    params = useParams(),
    kind = params.linkedSkuId ? 'skus' : kindFromPath(location.pathname),
    transition = params.transition ?? '',
    maintain = useMaterialCan('skus'),
    grant = useMaterialCan(kind, actionPermission(kind, transition)),
    permission = {
      can: grant.can && (transition !== 'propose' || maintain.can),
      isPending:
        grant.isPending || (transition === 'propose' && maintain.isPending),
    },
    record = useMaterialRecord(
      kind,
      permission.can
        ? (params.linkedSkuId ?? params.sourceRequestId ?? params.recordId)
        : undefined,
    );
  if (permission.isPending) return <Loading />;
  return (
    <Action
      key={`${kind}-${params.linkedSkuId ?? params.recordId ?? params.sourceRequestId}-${transition}`}
      kind={kind}
      transition={transition}
      row={record.data?.data}
      error={record.error}
      permitted={permission.can}
      reload={() => record.refetch()}
    />
  );
}
function Action({
  kind,
  transition,
  row,
  error: loadError,
  permitted,
  reload,
}: {
  kind: ReturnType<typeof kindFromPath>;
  transition: string;
  row?: Row;
  error: unknown;
  permitted: boolean;
  reload: () => Promise<unknown>;
}) {
  const { t } = useTranslation(),
    api = useApiClient(),
    toaster = useToaster(),
    refresh = useMaterialRefresh(),
    location = useLocation(),
    navigate = useNavigate();
  const linkedSkus = Array.isArray(row?.linkedSkus)
    ? (row.linkedSkus as Row[])
    : [];
  const choosing = transition === 'resolve' || transition === 'propose';
  const active = linkedSkus.filter((v) => v.status === 'active');
  const defaultLinkedSkuId =
    transition === 'resolve' && active.length === 1 ? active[0].id : '';
  const [reason, setReason] = useState(''),
    [selectedSku, setSelectedSku] = useState<string | null>(null),
    [unitRule, setUnitRule] = useState('base'),
    [addAlias, setAddAlias] = useState(false),
    [q, setQ] = useState(''),
    [invalid, setInvalid] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [key] = useState(randomId),
    [conflict, setConflict] = useState(false);
  const sku = selectedSku ?? defaultLinkedSkuId;
  const completedRef = useRef(false);
  useNavigationGuard(() => completedRef.current || !busy);
  const search = useDebouncedValue(q.trim());
  const options = useQuery({
    queryKey: ['material-options', 'active-catalog', search],
    enabled: permitted && choosing,
    retry: false,
    queryFn: ({ signal }) =>
      api.request<{ data: Row[]; meta: { total: number } }>({
        path: 'materials/catalog',
        query: { q: search, pageSize: 100 },
        signal,
      }),
  });
  const catalog = useMaterialRecord(
    'skus',
    choosing && sku ? sku : undefined,
    true,
  );
  const candidates = options.data?.data ?? [];
  const selected = catalog.data?.data;
  const items =
    selected && !candidates.some((v) => v.id === selected.id)
      ? [selected, ...candidates]
      : candidates;
  const material = catalog.data?.data as
    | {
        baseUnitId?: string;
        baseUnitName?: string;
        packages?: {
          id: string;
          unitId: string;
          unitName: string;
          name: string;
          numerator: number;
          denominator: number;
        }[];
      }
    | undefined;
  const unitId =
    unitRule === 'base'
      ? material?.baseUnitId
      : material?.packages?.find((item) => item.id === unitRule)?.unitId;

  const sourceReview = useCan({
    resource: { type: 'composite', id: 'materials.sources' },
    action: 'resolve',
  });
  const allowed =
    permitted &&
    !(
      kind === 'requests' &&
      row?.sourceLinked &&
      ['resolve', 'return'].includes(transition) &&
      !sourceReview.can
    ) &&
    row?.workflow?.available.some((a) => a.name === transition && a.allowed);
  const exit = () => {
    if (!busy)
      void navigate(
        { pathname: '..', search: location.search },
        { relative: 'route', replace: true },
      );
  };
  useEffect(() => {
    if (!busy) return;
    const guard = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [busy]);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !row || !allowed || conflict) return;
    if (
      !reason.trim() ||
      (choosing &&
        (!sku ||
          catalog.isError ||
          catalog.isLoading ||
          (transition === 'resolve' && !unitId)))
    ) {
      setInvalid(true);
      document
        .getElementById(
          choosing && !sku
            ? 'material-resolved-sku'
            : transition === 'resolve' && !unitId
              ? 'material-resolved-unit'
              : 'material-action-reason',
        )
        ?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const response = await api.request<{ data: Row }>({
        path: `materials/${kind}/${row.id}/${transition}`,
        method: 'POST',
        json: {
          version: row.lifecycleVersion,
          requestKey: key,
          reason,
          ...(transition === 'propose' ? { resolvedSkuId: sku } : {}),
          ...(transition === 'resolve'
            ? {
                resolvedSkuId: sku,
                resolvedUnitId: unitId,
                ...(unitRule !== 'base'
                  ? { resolvedUnitRuleId: unitRule }
                  : {}),
                addAlias,
              }
            : {}),
        },
      });
      await refresh(response.data, kind);
      toaster.show({
        type: 'success',
        title: t('materials.actionSuccess', {
          action: t(
            kind === 'requests' && transition === 'submit'
              ? 'materials.flow.submitRequest'
              : `materials.transitions.${transition}`,
          ),
          name: row.name,
        }),
      });
      completedRef.current = true;
      await navigate(
        { pathname: '..', search: location.search },
        { relative: 'route', replace: true },
      );
    } catch (e) {
      setError(e);
      if (e instanceof ApiClientError && e.status === 409) setConflict(true);
    } finally {
      setBusy(false);
    }
  };
  const buttons = !allowed ? (
    <Button variant='outline' onClick={exit}>
      {t('materials.cancel')}
    </Button>
  ) : (
    <>
      <Button variant='outline' disabled={busy} onClick={exit}>
        {t('materials.cancel')}
      </Button>
      <Button
        form='material-action'
        type='submit'
        variant={
          ['deactivate', 'withdraw'].includes(transition)
            ? 'destructive'
            : 'default'
        }
        disabled={
          busy ||
          !allowed ||
          conflict ||
          (choosing &&
            (!sku ||
              catalog.isError ||
              catalog.isLoading ||
              (transition === 'resolve' && !unitId)))
        }
      >
        {t(
          busy
            ? 'materials.saving'
            : kind === 'requests' && transition === 'submit'
              ? 'materials.flow.submitRequest'
              : `materials.transitions.${transition}`,
        )}
      </Button>
    </>
  );
  const content = !permitted ? (
    <p>{t('materials.actionUnavailable')}</p>
  ) : loadError ? (
    <ErrorNotice error={loadError} />
  ) : !row ? (
    <Loading />
  ) : !allowed ? (
    <p>{t('materials.actionUnavailable')}</p>
  ) : (
    <form
      id='material-action'
      noValidate
      onSubmit={(e) => void send(e)}
      className='flex flex-col gap-4'
    >
      {error ? <ErrorNotice error={error} /> : null}
      {conflict ? (
        <Button
          type='button'
          variant='outline'
          onClick={() => void reload().then(() => setConflict(false))}
        >
          {t('materials.reload')}
        </Button>
      ) : null}
      {choosing ? (
        <>
          <p className='text-sm text-muted-foreground'>
            {[row.name, text(row.specification), text(row.proposedUnit)]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <Field>
            <FieldLabel htmlFor='material-resolve-search'>
              {t('materials.search')}
            </FieldLabel>
            <Input
              id='material-resolve-search'
              maxLength={200}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              disabled={busy}
            />
          </Field>
          {options.isError ? (
            <ErrorNotice
              error={options.error}
              retry={() => void options.refetch()}
            />
          ) : null}
          {options.isSuccess &&
            !options.isFetching &&
            candidates.length === 0 && (
              <p role='status' className='text-sm text-muted-foreground'>
                {t('materials.noResults')}
              </p>
            )}
          <Field data-invalid={invalid && !sku}>
            <FieldLabel htmlFor='material-resolved-sku'>
              {t('materials.fields.resolvedSkuId')} *
            </FieldLabel>
            <MaterialSelect
              id='material-resolved-sku'
              label={t('materials.fields.resolvedSkuId')}
              value={sku}
              onChange={(value) => {
                setSelectedSku(value);
                setUnitRule('base');
              }}
              disabled={busy}
              invalid={invalid && !sku}
              items={[
                { value: '', label: t('materials.choose') },
                ...items
                  .filter((v) => v.status === 'active')
                  .map((v) => ({
                    value: v.id,
                    label: [
                      v.name,
                      ...Object.values(
                        (v.attributeValues ?? {}) as Record<string, string>,
                      ),
                      v.code,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  })),
              ]}
            />
            <FieldDescription>
              {t(
                transition === 'propose'
                  ? 'materials.flow.proposeHelp'
                  : row.sourceLinked
                    ? 'materials.resolveHelp'
                    : 'materials.flow.independentHelp',
              )}
            </FieldDescription>
            {invalid && !sku ? (
              <FieldError>{t('materials.required')}</FieldError>
            ) : null}
          </Field>
          {catalog.isError ? (
            <ErrorNotice
              error={catalog.error}
              retry={() => void catalog.refetch()}
            />
          ) : null}
          {transition === 'resolve' && material ? (
            <Field data-invalid={invalid && !unitId}>
              <FieldLabel htmlFor='material-resolved-unit'>
                {t('materials.fields.resolvedUnitId')} *
              </FieldLabel>
              <MaterialSelect
                id='material-resolved-unit'
                label={t('materials.fields.resolvedUnitId')}
                value={unitRule}
                onChange={setUnitRule}
                disabled={busy}
                invalid={invalid && !unitId}
                items={[
                  {
                    value: 'base',
                    label: `${material.baseUnitName ?? ''} · 1/1`,
                  },
                  ...(material.packages ?? []).map((item) => ({
                    value: item.id,
                    label: `${item.name} · ${item.unitName} · ${item.numerator}/${item.denominator} ${material.baseUnitName ?? ''}`,
                  })),
                ]}
              />
              {invalid && !unitId ? (
                <FieldError>{t('materials.required')}</FieldError>
              ) : null}
            </Field>
          ) : null}
          {transition === 'resolve' && Boolean(row.sourceLinked) && (
            <Field>
              <label className='flex items-start gap-2 text-sm'>
                <Checkbox
                  checked={addAlias}
                  onCheckedChange={(checked) => setAddAlias(checked === true)}
                  disabled={busy}
                />
                <span>{t('materials.addAlias', { name: row.name })}</span>
              </label>
              <FieldDescription>{t('materials.addAliasHelp')}</FieldDescription>
            </Field>
          )}
          {options.data && options.data.meta.total > 100 ? (
            <p className='text-sm text-muted-foreground'>
              {t('materials.optionCap', { limit: 100 })}
            </p>
          ) : null}
        </>
      ) : null}
      {!error && transition !== 'submit' && (
        <PurchaseReferenceNotice
          domain='materials'
          kind={kind}
          id={row?.id}
          busy={busy}
        />
      )}
      <Field data-invalid={invalid && !reason.trim()}>
        <FieldLabel htmlFor='material-action-reason'>
          {t('materials.fields.reason')} *
        </FieldLabel>
        <Textarea
          id='material-action-reason'
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-invalid={invalid && !reason.trim()}
          aria-required
          disabled={busy}
          maxLength={1000}
        />
        {invalid && !reason.trim() ? (
          <FieldError>{t('materials.required')}</FieldError>
        ) : null}
      </Field>
    </form>
  );
  const title =
    row?.name && permitted
      ? t('materials.actionTitle', {
          action: t(
            kind === 'requests' && transition === 'submit'
              ? 'materials.flow.submitRequest'
              : `materials.transitions.${transition}`,
          ),
          name: row.name,
        })
      : t('materials.detail');
  return allowed && ['deactivate', 'withdraw'].includes(transition) ? (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) exit();
      }}
    >
      <AlertDialogContent className='flex flex-col overflow-y-hidden'>
        <AlertDialogHeader className='shrink-0'>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('materials.actionConsequence')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className='min-h-0 flex-1 overflow-y-auto'>{content}</div>
        <AlertDialogFooter className='shrink-0'>{buttons}</AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ) : (
    <RouteDialog title={title} beforeClose={() => !busy} footer={buttons}>
      {content}
    </RouteDialog>
  );
}
