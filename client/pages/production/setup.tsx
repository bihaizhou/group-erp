import { ShiftSelect } from './shift-controls.js';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { DatePicker } from '#components/date-picker';
import { useSettingsLeave } from '../settings/hooks.js';
import { ConfirmAction } from '../settings/shared.js';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient } from '@nocobase/app-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { Button } from '#components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import { Input } from '#components/ui/input';

import { randomUuid } from '#lib/random-id';
import { useProductionAccess } from './access.js';
import { ReadOnlyNotice } from '#components/read-only-notice';
import type {
  ProductionMaterialRole,
  ProductionSetup,
  ProductionSetupUnit,
  ProductionUnitMaterial,
  ProductionUnitProfile,
} from './model.js';

type SetupResult = { data: ProductionSetup };
type MaterialDraft = {
  key: string;
  warehouseAuto: boolean;
  skuId: string;
  role: ProductionMaterialRole;
  outputType: 'metal' | 'sand' | null;
  defaultWarehouseId: string;
  notes: string;
};

const materialRoles: ProductionMaterialRole[] = [
  'feedstock',
  'product',
  'byproduct',
  'auxiliary',
];

const emptyMaterial = (defaultWarehouseId = ''): MaterialDraft => ({
  key: randomUuid(),
  warehouseAuto: true,
  skuId: '',
  role: 'product',
  outputType: 'metal',
  defaultWarehouseId,
  notes: '',
});

function UnitEditor({
  unit,
  profile,
  materials,
  setup,
  onSaved,
  changed,
  setBusy,
}: {
  unit: ProductionSetupUnit;
  profile: ProductionUnitProfile | undefined;
  materials: ProductionUnitMaterial[];
  setup: ProductionSetup;
  onSaved: () => void;
  changed: (value: boolean) => void;
  setBusy: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const access = useProductionAccess();
  const pageFields = usePageFieldVisibility('production-setup');
  const showProfileField = (field: string) =>
    pageFields.visible('production.setupUnit', field);
  const showMaterialField = (field: string) =>
    pageFields.visible('production.setupMaterial', field);
  const materialColumnCount =
    3 +
    ['role', 'defaultWarehouseId', 'notes'].filter(showMaterialField).length;
  const [lineCode, setLineCode] = useState(profile?.lineCode ?? '');
  const [processType, setProcessType] = useState(profile?.processType ?? '');
  const [designCapacityTpd, setDesignCapacityTpd] = useState(
    profile?.designCapacityTpd ? String(profile.designCapacityTpd) : '',
  );
  const [commissionDate, setCommissionDate] = useState(
    profile?.commissionDate ?? '',
  );
  const [region, setRegion] = useState(profile?.region ?? '');
  const [gatewayKey, setGatewayKey] = useState(profile?.gatewayKey ?? '');
  const [fuxaPageKey, setFuxaPageKey] = useState(profile?.fuxaPageKey ?? '');
  const [status, setStatus] = useState<'active' | 'inactive'>(
    profile?.status === 'inactive' ? 'inactive' : 'active',
  );
  const [rows, setRows] = useState<MaterialDraft[]>(() =>
    materials.map((material) => ({
      key: randomUuid(),
      warehouseAuto: !material.defaultWarehouseId,
      skuId: material.skuId,
      role: material.role,
      outputType:
        material.outputType ??
        (material.role === 'product'
          ? 'metal'
          : material.role === 'byproduct'
            ? 'sand'
            : null),
      defaultWarehouseId: material.defaultWarehouseId ?? '',
      notes: material.notes ?? '',
    })),
  );
  const [notice, setNotice] = useState('');
  const [notesShown, setNotesShown] = useState(() =>
    materials.some((m) => !!m.notes),
  );
  const blank = rows.findIndex((r) => !r.skuId);
  const warehouses = setup.warehouses.filter(
    (warehouse) => warehouse.subjectId === unit.subjectId,
  );
  const pickWarehouse = (
    role: ProductionMaterialRole,
    outputType: 'metal' | 'sand' | null,
  ): string => {
    if (warehouses.length === 1) return warehouses[0].id;
    const matchBy = (keywords: string[]) =>
      warehouses.find((w) => {
        const hay = `${w.code} ${w.name}`.toUpperCase();
        return keywords.some((kw) => hay.includes(kw));
      })?.id ?? '';
    if (role === 'feedstock') {
      return matchBy(['RAW', 'SLAG', '原渣', '原料']);
    }
    if (role === 'auxiliary') {
      return matchBy(['AUX', 'SPARE', '辅料', '备件']);
    }
    if (outputType === 'sand' || (!outputType && role === 'byproduct')) {
      return matchBy(['SAND', 'TAIL', '尾砂', '砂']);
    }
    return matchBy(['METAL', 'FINISHED', '金属', '成品']);
  };
  const describeError = (error: unknown) => {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('DUPLICATE_MATERIAL'))
      return t('production.setupDuplicateSkuError');
    if (message.includes('OUTPUT_TYPE_DUPLICATE'))
      return t('production.setupOutputTypeDuplicateError');
    if (message.includes('SKU_NOT_FOUND'))
      return t('production.setupSkuNotFoundError');
    if (message.includes('WAREHOUSE_NOT_FOUND'))
      return t('production.setupWarehouseError');
    return t('production.saveFailed');
  };
  const save = useMutation({
    retry: false,
    mutationFn: () =>
      api.request<SetupResult>({
        path: `production/setup/${unit.id}`,
        method: 'PUT',
        json: {
          lineCode: lineCode || null,
          processType: processType || null,
          designCapacityTpd: designCapacityTpd
            ? Number(designCapacityTpd)
            : null,
          commissionDate: commissionDate || null,
          region: region || null,
          gatewayKey: gatewayKey || null,
          fuxaPageKey: fuxaPageKey || null,
          status,
          materials: rows.map((row, index) => ({
            skuId: row.skuId,
            role: row.role,
            outputType:
              row.role === 'product' || row.role === 'byproduct'
                ? row.outputType
                : null,
            defaultWarehouseId: row.defaultWarehouseId || null,
            sortOrder: index * 10,
            notes: row.notes || null,
          })),
        },
      }),
    onSettled: () => setBusy(false),
    onSuccess: () => {
      setNotice(t('production.entry.sameSetup'));
      onSaved();
    },
    onError: (error) => {
      setNotice(describeError(error));
    },
  });
  const updateRow = (index: number, patch: Partial<MaterialDraft>) =>
    setRows((current) =>
      current.map((row, position) =>
        position === index ? { ...row, ...patch } : row,
      ),
    );
  const duplicate = (() => {
    const seen = new Set<string>();
    for (const row of rows) {
      if (!row.skuId) continue;
      if (seen.has(row.skuId)) return true;
      seen.add(row.skuId);
    }
    return false;
  })();
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2'>
        <div>
          <CardTitle className='text-base'>
            {t('production.unitProfile')}
          </CardTitle>
          <CardDescription>{t('production.entry.setupHelp')}</CardDescription>
        </div>
        {fuxaPageKey.trim() ? (
          <Button
            type='button'
            size='sm'
            variant='outline'
            nativeButton={false}
            render={
              <a
                href={
                  /^(https?:\/\/|\/)/iu.test(fuxaPageKey.trim())
                    ? fuxaPageKey.trim()
                    : `/fuxa/view/${encodeURIComponent(fuxaPageKey.trim())}`
                }
                target='_blank'
                rel='noreferrer'
              />
            }
          >
            <ExternalLink className='size-3.5' />
            {t('enterprise.frontline.scadaMonitor')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className='flex flex-col gap-4'>
        <fieldset
          disabled={save.isPending || !access.canManage}
          className='flex min-w-0 flex-col gap-4'
          onChangeCapture={() => {
            changed(true);
            setNotice('');
          }}
        >
          <div className='grid gap-3 sm:grid-cols-3'>
            {' '}
            {showProfileField('lineCode') ? (
              <label className='grid gap-1 text-sm'>
                <span>{t('production.setupFields.lineCode')}</span>
                <Input
                  value={lineCode}
                  onChange={(event) => setLineCode(event.target.value)}
                  placeholder={t('production.setupFields.lineCodePlaceholder')}
                />
              </label>
            ) : null}
            {showProfileField('processType') ? (
              <label className='grid gap-1 text-sm'>
                <span>{t('production.setupFields.processType')}</span>
                <Input
                  value={processType}
                  onChange={(event) => setProcessType(event.target.value)}
                  placeholder={t(
                    'production.setupFields.processTypePlaceholder',
                  )}
                />
              </label>
            ) : null}{' '}
            {showProfileField('status') ? (
              <label className='grid gap-1 text-sm'>
                <span>{t('production.setupFields.status')}</span>
                <ShiftSelect
                  value={status}
                  onChange={(event) =>
                    setStatus(event.target.value as 'active' | 'inactive')
                  }
                >
                  <option value='active'>
                    {t('production.setupFields.active')}
                  </option>
                  <option value='inactive'>
                    {t('production.setupFields.inactive')}
                  </option>
                </ShiftSelect>
              </label>
            ) : null}
          </div>
          <Collapsible className='rounded-lg border px-3 py-2'>
            <CollapsibleTrigger className='flex w-full cursor-pointer items-center justify-between text-sm text-muted-foreground'>
              {t('production.entry.extraSetup')}
              <ChevronDown className='size-4' />
            </CollapsibleTrigger>
            <CollapsibleContent
              keepMounted
              className='mt-3 grid gap-3 sm:grid-cols-3'
            >
              {' '}
              {showProfileField('designCapacityTpd') ? (
                <label className='grid gap-1 text-sm'>
                  <span>{t('production.setupFields.designCapacityTpd')}</span>
                  <Input
                    type='number'
                    min='0'
                    value={designCapacityTpd}
                    onChange={(event) =>
                      setDesignCapacityTpd(event.target.value)
                    }
                  />
                </label>
              ) : null}{' '}
              {showProfileField('commissionDate') ? (
                <label className='grid gap-1 text-sm'>
                  <span>{t('production.setupFields.commissionDate')}</span>
                  <DatePicker
                    label={t('production.setupFields.commissionDate')}
                    value={commissionDate}
                    onChange={(date) => {
                      setCommissionDate(date);
                      changed(true);
                    }}
                  />
                </label>
              ) : null}
              {showProfileField('region') ? (
                <label className='grid gap-1 text-sm'>
                  <span>{t('production.setupFields.region')}</span>
                  <Input
                    value={region}
                    onChange={(event) => setRegion(event.target.value)}
                  />
                </label>
              ) : null}
            </CollapsibleContent>
          </Collapsible>

          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div>
              <p className='text-sm font-medium'>
                {t('production.materialConfig')}
              </p>
              <p className='text-xs text-muted-foreground'>
                {t('production.materialConfigHint')}
              </p>
            </div>
            <div className='flex flex-wrap gap-2'>
              {showMaterialField('notes') && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  aria-pressed={notesShown}
                  onClick={() => setNotesShown(!notesShown)}
                >
                  {t('production.entry.addNote')}
                </Button>
              )}
              <Button
                variant='outline'
                id='setup-add-material'
                disabled={!access.canManage || blank >= 0}
                onClick={() => {
                  changed(true);
                  const row = emptyMaterial(pickWarehouse('product', 'metal'));
                  setRows((current) => [...current, row]);
                  requestAnimationFrame(() =>
                    document.getElementById('cfg-' + row.key)?.focus(),
                  );
                }}
              >
                <Plus />
                {t('production.materialAdd')}
              </Button>
            </div>
          </div>
          <div className='overflow-x-auto rounded-xl border'>
            <table
              data-mobile-ledger
              className='w-full text-sm max-md:[&_select]:w-full max-md:[&_input]:w-full'
            >
              <thead className='bg-muted/50 text-left'>
                <tr>
                  <th className='px-3 py-2'>
                    {t('production.setupFields.sku')}
                  </th>
                  {showMaterialField('role') ? (
                    <th className='px-3 py-2'>
                      {t('production.setupFields.role')}
                    </th>
                  ) : null}
                  <th className='px-3 py-2'>
                    {t('production.setupFields.outputType')}
                  </th>
                  {showMaterialField('defaultWarehouseId') ? (
                    <th className='px-3 py-2'>
                      {t('production.setupFields.defaultWarehouse')}
                    </th>
                  ) : null}
                  {notesShown && showMaterialField('notes') ? (
                    <th className='px-3 py-2'>
                      {t('production.setupFields.notes')}
                    </th>
                  ) : null}
                  <th className='whitespace-nowrap px-3 py-2 text-right'>
                    {t('production.actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td
                      className='px-3 py-4 text-sm text-muted-foreground'
                      colSpan={materialColumnCount}
                    >
                      {t('production.materialEmpty')}
                    </td>
                  </tr>
                ) : null}
                {rows.map((row, index) => (
                  <tr key={row.key} className='border-t'>
                    <td className='px-3 py-2'>
                      <ShiftSelect
                        className={`min-w-0 md:min-w-[220px] md:max-w-[260px]`}
                        aria-label={t('production.setupFields.sku')}
                        id={'cfg-' + row.key}
                        aria-invalid={!row.skuId}
                        value={row.skuId}
                        onChange={(event) =>
                          updateRow(index, { skuId: event.target.value })
                        }
                      >
                        <option value=''>
                          {t('production.setupFields.chooseMaterial')}
                        </option>
                        {setup.skus.map((sku) => (
                          <option
                            key={sku.id}
                            value={sku.id}
                            disabled={rows.some(
                              (item) =>
                                item.key !== row.key && item.skuId === sku.id,
                            )}
                          >
                            {sku.name} · {sku.code}
                            {sku.unit ? ` (${sku.unit})` : ''}
                          </option>
                        ))}
                      </ShiftSelect>
                    </td>
                    {showMaterialField('role') ? (
                      <td className='whitespace-nowrap px-3 py-2'>
                        <ShiftSelect
                          className={`min-w-0 md:min-w-28`}
                          aria-label={t('production.setupFields.role')}
                          value={row.role}
                          onChange={(event) => {
                            const role = event.target
                              .value as ProductionMaterialRole;
                            const nextOutputType =
                              role === 'product'
                                ? 'metal'
                                : role === 'byproduct'
                                  ? 'sand'
                                  : null;
                            updateRow(index, {
                              role,
                              outputType: nextOutputType,
                              ...(!row.warehouseAuto
                                ? {}
                                : {
                                    defaultWarehouseId: pickWarehouse(
                                      role,
                                      nextOutputType,
                                    ),
                                  }),
                            });
                          }}
                        >
                          {materialRoles.map((role) => (
                            <option key={role} value={role}>
                              {t(`production.materialRoles.${role}`)}
                            </option>
                          ))}
                        </ShiftSelect>
                      </td>
                    ) : null}
                    <td className='whitespace-nowrap px-3 py-2'>
                      {row.role === 'product' || row.role === 'byproduct' ? (
                        <ShiftSelect
                          className={`min-w-0 md:min-w-36`}
                          aria-label={t('production.setupFields.outputType')}
                          value={row.outputType ?? 'metal'}
                          onChange={(event) => {
                            const nextOutputType = event.target.value as
                              'metal' | 'sand';
                            updateRow(index, {
                              outputType: nextOutputType,
                              ...(!row.warehouseAuto
                                ? {}
                                : {
                                    defaultWarehouseId: pickWarehouse(
                                      row.role,
                                      nextOutputType,
                                    ),
                                  }),
                            });
                          }}
                        >
                          <option value='metal'>
                            {t('production.outputTypes.metal')}
                          </option>
                          <option value='sand'>
                            {t('production.outputTypes.sand')}
                          </option>
                        </ShiftSelect>
                      ) : (
                        <span className='text-xs text-muted-foreground'>—</span>
                      )}
                    </td>
                    {showMaterialField('defaultWarehouseId') ? (
                      <td className='px-3 py-2'>
                        <ShiftSelect
                          className={`min-w-0 md:min-w-40`}
                          aria-label={t(
                            'production.setupFields.defaultWarehouse',
                          )}
                          value={row.defaultWarehouseId}
                          onChange={(event) =>
                            updateRow(index, {
                              defaultWarehouseId: event.target.value,
                              warehouseAuto: false,
                            })
                          }
                        >
                          <option value=''>
                            {t('production.setupFields.noWarehouse')}
                          </option>
                          {warehouses.map((warehouse) => (
                            <option key={warehouse.id} value={warehouse.id}>
                              {warehouse.name}
                              {warehouses.filter(
                                (other) => other.name === warehouse.name,
                              ).length > 1
                                ? ' · ' + warehouse.code
                                : ''}
                            </option>
                          ))}
                        </ShiftSelect>
                      </td>
                    ) : null}
                    {notesShown && showMaterialField('notes') ? (
                      <td className='px-3 py-2'>
                        <Input
                          className='min-w-0 md:min-w-40'
                          aria-label={t('production.setupFields.notes')}
                          value={row.notes}
                          onChange={(event) =>
                            updateRow(index, { notes: event.target.value })
                          }
                        />
                      </td>
                    ) : null}
                    <td className='px-3 py-2 text-right'>
                      <Button
                        variant='ghost'
                        size='icon-sm'
                        aria-label={t('production.remove')}
                        title={t('production.remove')}
                        disabled={!access.canManage}
                        onClick={() => {
                          changed(true);
                          setRows((current) =>
                            current.filter((_, position) => position !== index),
                          );
                          requestAnimationFrame(() =>
                            document
                              .getElementById('setup-add-material')
                              ?.focus(),
                          );
                        }}
                      >
                        <Trash2 className='size-4' />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {duplicate ? (
            <p className='text-sm text-destructive' role='alert'>
              {t('production.setupDuplicateSkuError')}
            </p>
          ) : null}
          {blank >= 0 && (
            <p className='text-sm text-destructive' role='alert'>
              {t('production.entry.missingSku')}
            </p>
          )}
          <Collapsible className='rounded-lg border px-3 py-2'>
            <CollapsibleTrigger className='flex w-full cursor-pointer items-center justify-between text-sm text-muted-foreground'>
              {t('production.setupFields.advancedIntegration')}
              <ChevronDown className='size-4' />
            </CollapsibleTrigger>
            <CollapsibleContent keepMounted>
              {' '}
              <div className='mt-3 grid gap-3 sm:grid-cols-2'>
                <label className='grid gap-1 text-sm'>
                  <span>{t('production.setupFields.gatewayKey')}</span>
                  <Input
                    value={gatewayKey}
                    onChange={(event) => setGatewayKey(event.target.value)}
                  />
                </label>
                <label className='grid gap-1 text-sm'>
                  <span>{t('production.setupFields.fuxaPageKey')}</span>
                  <Input
                    value={fuxaPageKey}
                    onChange={(event) => setFuxaPageKey(event.target.value)}
                  />
                </label>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </fieldset>
        <ReadOnlyNotice
          canManage={access.canManage}
          canApprove={access.canApprove}
        />
        <div className='flex items-center gap-3 border-t pt-4'>
          <Button
            onClick={() => {
              setNotice('');
              setBusy(true);
              save.mutate();
            }}
            disabled={
              save.isPending || blank >= 0 || duplicate || !access.canManage
            }
          >
            <Save />
            {save.isPending ? t('production.saving') : t('production.save')}
          </Button>
          {notice ? (
            <p className='text-sm text-muted-foreground' role='status'>
              {notice}
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

export default function ProductionSetupPage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const urlSubjectId = params.get('subjectId') ?? '';
  const [unitId, setUnitId] = useState(() => params.get('unitId') ?? '');
  const [revision, setRevision] = useState(0);
  const [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [target, setTarget] = useState('');
  const leave = useSettingsLeave(dirty, busy);
  const setup = useQuery({
    retry: false,
    queryKey: ['production-setup'],
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      api.request<SetupResult>({ path: 'production/setup', signal }),
  });
  const data = setup.data?.data;
  const scopedUnits = (data?.units ?? []).filter(
    (row) => !urlSubjectId || row.subjectId === urlSubjectId,
  );
  const configuredUnit = scopedUnits.find(
    (row) =>
      data?.materials.some((material) => material.unitId === row.id) ||
      data?.profiles.some((profile) => profile.unitId === row.id),
  );
  const unit =
    scopedUnits.find((row) => row.id === unitId) ??
    configuredUnit ??
    scopedUnits[0];
  return (
    <PageContainer className='max-w-7xl'>
      <PageHeader
        title={t('production.setup')}
        description={t('production.setupDescription')}
        actions={
          <Button
            variant='outline'
            onClick={() => {
              void setup.refetch().then((result) => {
                if (result.isSuccess) setRevision((v) => v + 1);
              });
            }}
            disabled={setup.isFetching || dirty || busy}
          >
            <RefreshCw className={setup.isFetching ? 'animate-spin' : ''} />
            {t('production.refresh')}
          </Button>
        }
      />
      {setup.isError ? (
        <p className='text-sm text-destructive' role='alert'>
          {t('production.loadFailed')}
        </p>
      ) : setup.isPending ? (
        <p role='status'>{t('production.loading')}</p>
      ) : !data || !scopedUnits.length ? (
        <p className='text-sm text-muted-foreground'>
          {t('production.noUnits')}
        </p>
      ) : (
        <>
          <label className='grid max-w-sm gap-1 text-sm'>
            <span>{t('production.unit')}</span>
            <ShiftSelect
              value={unit?.id ?? ''}
              aria-label={t('production.unit')}
              disabled={busy}
              onChange={(event) => {
                const id = event.target.value;
                if (dirty) setTarget(id);
                else setUnitId(id);
              }}
            >
              {scopedUnits.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </ShiftSelect>
          </label>
          {unit ? (
            <fieldset className='min-w-0' disabled={setup.isFetching}>
              <UnitEditor
                key={unit.id + ':' + revision}
                changed={setDirty}
                setBusy={setBusy}
                unit={unit}
                profile={data.profiles.find((row) => row.unitId === unit.id)}
                materials={data.materials.filter(
                  (row) => row.unitId === unit.id,
                )}
                setup={data}
                onSaved={() => {
                  setDirty(false);
                  for (const key of [
                    'production-setup',
                    'production-shift-report-setup',
                    'production-report-context',
                    'production-report',
                  ])
                    void queryClient.invalidateQueries({ queryKey: [key] });
                }}
              />
            </fieldset>
          ) : null}
        </>
      )}
      {leave.dialog}
      <ConfirmAction
        open={Boolean(target)}
        title={t('settings.discardTitle')}
        description={t('settings.discardHint')}
        busy={busy}
        onCancel={() => setTarget('')}
        onConfirm={() => {
          setDirty(false);
          setUnitId(target);
          setTarget('');
        }}
      />
    </PageContainer>
  );
}
