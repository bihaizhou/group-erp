import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import {
  warehouseAddressKeys,
  warehouseAddressParts,
} from '../../../shared/warehouse-address.js';
import { QuickReference } from './quick-reference.js';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { FuturesFields } from './futures.js';
import { PurchaseReferenceNotice } from '#components/purchase-reference-notice';
import { useMemo, useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ApiClientError,
  useApiClient,
  useToaster,
  useNavigationGuard,
} from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router';
import { Plus, Search, Trash2 } from 'lucide-react';
import { RouteDialog } from '#components/route-dialog';
import { RouteChildPage } from '#components/route-child-page';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { BackButton } from '#components/back-button';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { Checkbox } from '#components/ui/checkbox';
import { randomId } from '#lib/random-id';
import {
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldSet,
  FieldLegend,
} from '#components/ui/field';
import { Alert, AlertDescription } from '#components/ui/alert';
import { useDiscardConfirm } from '../people/use-discard-confirm.js';
import { useCurrentCompany } from '../../company/use-company-scope.js';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import {
  pathFor,
  kindFromPath,
  canEdit,
  fields,
  pageId,
  large,
  governed,
  referenceIds,
  text,
  type Kind,
  type Row,
  type Attribute,
} from './model.js';
import {
  useMaterialCan,
  useMaterialOptions,
  useMaterialRecord,
  useMaterialError,
  useMaterialNameCode,
  useMaterialRefresh,
} from './hooks.js';
import { Loading, ErrorNotice, MaterialSelect } from './controls.js';
import { SimilarNameNotice } from './similar-name-notice.js';

const materialResources: Record<Kind, string> = {
  names: 'name',
  skus: 'sku',
  templates: 'template',
  units: 'unit',
  unitRules: 'unitRule',
  references: 'reference',
  tags: 'tag',
  tagLinks: 'tagLink',
  requests: 'request',
  warehouses: 'warehouse',
};

export default function MaterialFormPage({
  kind: fixedKind,
}: { kind?: Kind } = {}) {
  const location = useLocation(),
    params = useParams(),
    navigate = useNavigate(),
    { t } = useTranslation();
  const fromRequest = location.pathname.endsWith('/newSku');
  const directNewGovernanceRequest =
    !fixedKind &&
    kindFromPath(location.pathname) === 'requests' &&
    location.pathname.endsWith('/new');
  const kind =
      fixedKind ??
      (fromRequest || params.linkedSkuId
        ? 'skus'
        : kindFromPath(location.pathname)),
    id = fromRequest
      ? undefined
      : (params.linkedSkuId ?? params.recordId ?? params.sourceRequestId);
  const pageKey = location.pathname.endsWith('/newSku')
    ? 'warehouse-material-requests-new-sku'
    : location.pathname.endsWith('/newRequest')
      ? 'warehouse-materials-request-material'
      : location.pathname.endsWith('/new')
        ? `${pageId(kind)}-new`
        : id
          ? `${pageId(kind)}-edit`
          : undefined;
  const readPage = useCan({
    resource: { type: 'page', id: pageId(kind) },
    action: 'access',
  });
  const canWrite = useMaterialCan(kind),
    record = useMaterialRecord(kind, canWrite.can ? id : undefined),
    sourceRequest = useMaterialRecord(
      'requests',
      fromRequest && canWrite.can ? params.sourceRequestId : undefined,
    ),
    discard = useDiscardConfirm();
  const [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const complete = large.includes(kind),
    savedRef = useRef(false);
  useNavigationGuard(
    () =>
      savedRef.current ||
      (!busy && (!dirty || window.confirm(t('materials.unsaved')))),
  );
  useEffect(() => {
    if (!dirty && !busy) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, busy]);
  const exit = async (force = false, savedId?: string) => {
    if (busy && !force) return;
    if (force || !dirty || (await discard.confirm())) {
      savedRef.current = true;
      const origin = location.state as {
        fromMaterial?: string;
        returnSearch?: string;
      } | null;
      const fromSku = new URLSearchParams(location.search).get('fromSku');
      if (
        savedId &&
        readPage.can &&
        (kind === 'references' || kind === 'unitRules')
      ) {
        await navigate(
          { pathname: pathFor(kind) + '/' + savedId, search: location.search },
          { replace: true },
        );
        return;
      }
      if (
        fromSku &&
        fromSku === origin?.fromMaterial &&
        ['references', 'tagLinks', 'unitRules'].includes(kind) &&
        /^[a-f0-9-]{36}$/i.test(fromSku)
      ) {
        await navigate(
          {
            pathname: pathFor('skus') + '/' + fromSku,
            search: text(origin?.returnSearch),
          },
          { replace: true },
        );
        return;
      }
      if (
        savedId &&
        (kind === 'skus' || kind === 'requests') &&
        (readPage.can || fromRequest)
      ) {
        const pathname = fromRequest
          ? pathFor('requests') +
            '/' +
            params.sourceRequestId +
            '/skus/' +
            savedId
          : pathFor(kind) + '/' + savedId;
        await navigate(
          {
            pathname,
            search:
              fixedKind === 'requests' ? '?status=draft' : location.search,
          },
          { replace: true },
        );
        return;
      }
      await navigate(
        { pathname: '..', search: location.search },
        { relative: 'route', replace: true },
      );
    }
  };
  if (directNewGovernanceRequest) {
    return (
      <Navigate
        to={{ pathname: '..', search: location.search }}
        relative='route'
        replace
      />
    );
  }
  const title =
    !id && kind === 'warehouses'
      ? t('materials.addWarehouse')
      : !id && kind === 'requests'
        ? t('materials.requestNew')
        : !id && kind === 'skus'
          ? t('materials.createSku')
          : t(id ? 'materials.editRecord' : 'materials.create', {
              kind: t(`materials.kinds.${kind}`),
            });
  const content = canWrite.isPending ? (
    <Loading />
  ) : !canWrite.can ? (
    <p>{t('materials.http403')}</p>
  ) : record.isError ? (
    <ErrorNotice error={record.error} retry={() => void record.refetch()} />
  ) : id &&
    record.data &&
    !record.isFetching &&
    !canEdit(kind, record.data.data) ? (
    <p role='status'>{t('materials.errors.MATERIAL_USE_DRAFT')}</p>
  ) : fromRequest && sourceRequest.isError ? (
    <ErrorNotice
      error={sourceRequest.error}
      retry={() => void sourceRequest.refetch()}
    />
  ) : fromRequest &&
    sourceRequest.data &&
    sourceRequest.data.data.status !== 'pending' ? (
    <p role='status'>{t('materials.http409')}</p>
  ) : (id && !record.data) || (fromRequest && !sourceRequest.data) ? (
    <Loading />
  ) : (
    <RecordForm
      key={`${kind}-${id ?? params.sourceRequestId ?? 'new'}`}
      kind={kind}
      record={record.data?.data}
      sourceRequestId={fromRequest ? params.sourceRequestId : undefined}
      sourceRequest={fromRequest ? sourceRequest.data?.data : undefined}
      pageKey={pageKey}
      onBusy={setBusy}
      onDirty={setDirty}
      exit={exit}
      footer={footer}
      reload={() => void record.refetch()}
    />
  );
  return complete ? (
    <RouteChildPage>
      <PageContainer>
        <div
          className='contents'
          onClickCapture={(e) => {
            e.preventDefault();
            void exit();
          }}
        >
          <BackButton />
        </div>
        <PageHeader
          title={title}
          description={t(
            kind === 'skus'
              ? 'materials.entry.skuHelp'
              : kind === 'warehouses'
                ? 'materials.warehouseEntry'
                : 'materials.formDescription',
          )}
        />
        <div
          className={
            kind === 'skus' ? 'min-w-0 max-w-3xl' : 'min-w-0 max-w-2xl'
          }
        >
          {content}
        </div>
        {discard.dialog}
      </PageContainer>
    </RouteChildPage>
  ) : (
    <>
      <RouteDialog
        title={title}
        description={t(
          kind === 'warehouses'
            ? 'materials.warehouseEntry'
            : 'materials.formDescription',
        )}
        className={kind === 'tags' ? 'sm:max-w-md' : undefined}
        beforeClose={async () => !busy && (!dirty || (await discard.confirm()))}
        footer={<div ref={setFooter} />}
      >
        {content}
      </RouteDialog>
      {discard.dialog}
    </>
  );
}
function RecordForm({
  kind,
  record,
  sourceRequestId,
  sourceRequest,
  pageKey,
  onBusy,
  onDirty,
  exit,
  footer,
  reload,
}: {
  kind: Kind;
  record?: Row;
  sourceRequestId?: string;
  sourceRequest?: Row;
  pageKey?: string;
  onBusy: (v: boolean) => void;
  onDirty: (v: boolean) => void;
  exit: (saved?: boolean, savedId?: string) => Promise<void>;
  footer: HTMLDivElement | null;
  reload: () => void;
}) {
  const pageFields = usePageFieldVisibility(pageKey ?? '');
  const currentCompany = useCurrentCompany();
  const addressField = (key: string) =>
    kind === 'warehouses' && warehouseAddressKeys.some((k) => k === key);
  const capacityField = (key: string) =>
    kind === 'warehouses' &&
    ['capacity', 'capacityUnitId', 'warnPercent'].includes(key);
  const visibleFields = fields[kind].filter((spec) =>
    pageFields.visible(`materials.${materialResources[kind]}`, spec.key),
  );
  const { t } = useTranslation(),
    location = useLocation(),
    api = useApiClient(),
    toaster = useToaster(),
    refresh = useMaterialRefresh(),
    message = useMaterialError();
  const urlSubjectId = useMemo(() => {
    const raw = new URLSearchParams(location.search).get('subjectId') ?? '';
    return /^[a-f0-9-]{36}$/i.test(raw) ? raw : '';
  }, [location.search]);
  const [filterKey, setFilterKey] = useState('');
  const [fieldQuery, setFieldQuery] = useState<Record<string, string>>({}),
    [activeSearchField, setActiveSearchField] = useState<string>(''),
    [error, setError] = useState<unknown>(),
    [conflict, setConflict] = useState(false),
    [gone, setGone] = useState(false);
  const urlQueryName = useMemo(
    () =>
      (kind === 'requests' || kind === 'skus') && !record
        ? (new URLSearchParams(location.search).get('q') ?? '').trim()
        : '',
    [kind, record, location.search],
  );
  const active = Boolean(
    record && governed.includes(kind) && record.status === 'active',
  );
  const requestNotes = sourceRequest
    ? [text(sourceRequest.usage), text(sourceRequest.notes)]
        .filter(Boolean)
        .join('；')
    : '';
  const defaults: Record<string, unknown> = {
    name:
      record?.name ??
      (text(sourceRequest?.requestedName) ||
        text(sourceRequest?.name) ||
        urlQueryName),
    code: record?.code ?? '',
    notes: record?.notes ?? requestNotes,
    reason: '',
    attributeValues: record?.attributeValues ?? {},
    fields: record?.fields ?? [],
    ...Object.fromEntries(
      fields[kind].map((spec) => [
        spec.key,
        record?.[spec.key] ??
          (spec.type === 'boolean'
            ? false
            : (spec.choices?.[0] ??
              (spec.key === 'precision'
                ? '0'
                : spec.key === 'warnPercent'
                  ? '80'
                  : spec.key === 'variancePercent'
                    ? '3'
                    : spec.key === 'numerator' || spec.key === 'denominator'
                      ? '1'
                      : ''))),
      ]),
    ),
  };
  const fromSku = new URLSearchParams(location.search).get('fromSku');
  if (!record && fromSku && /^[a-f0-9-]{36}$/i.test(fromSku)) {
    if (kind === 'unitRules') defaults.skuId = fromSku;
    if (kind === 'references' || kind === 'tagLinks') {
      defaults.targetKind = 'skus';
      defaults.targetId = fromSku;
    }
  }
  const [quick, setQuick] = useState(''),
    [creating, setCreating] = useState(false);
  const [templateRowKeys, setTemplateRowKeys] = useState(() =>
    ((record?.fields ?? []) as Attribute[]).map(() => randomId()),
  );
  const schema = useMemo(
    () =>
      z.record(z.string(), z.unknown()).superRefine((values, ctx) => {
        const issue = (path: string, message: string) =>
          ctx.addIssue({ code: 'custom', path: path.split('.'), message });
        if (kind !== 'tagLinks' && !text(values.name).trim())
          issue('name', t('materials.required'));
        if (text(values.name).length > 200)
          issue('name', t('materials.maxLength', { max: 200 }));
        if (
          text(values.code) &&
          !/^[A-Z0-9][A-Z0-9_.-]{0,63}$/.test(text(values.code))
        )
          issue('code', t('materials.codeFormat'));
        if (record && !text(values.reason).trim())
          issue('reason', t('materials.required'));
        if (kind === 'warehouses') {
          const cap = text(values.capacity).trim();
          if (cap) {
            if (
              !/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/.test(cap) ||
              !/[1-9]/.test(cap)
            )
              issue('capacity', t('materials.decimal'));
            if (!text(values.capacityUnitId).trim())
              issue('capacityUnitId', t('materials.required'));
            const warn = text(values.warnPercent).trim();
            if (
              warn &&
              (!/^\d+$/.test(warn) || Number(warn) < 1 || Number(warn) > 100)
            )
              issue('warnPercent', t('materials.warnPercentRange'));
          }
          const parts = warehouseAddressParts(values);
          if (parts.some(Boolean)) {
            warehouseAddressKeys.forEach((key, index) => {
              if (!visibleFields.some((spec) => spec.key === key)) return;
              if (!parts[index])
                issue(key, t('materials.warehouseAddressRequired'));
              else if (/[<>]/.test(parts[index]))
                issue(key, t('materials.warehouseAddressInvalid'));
            });
          }
        }
        for (const spec of visibleFields) {
          if (
            spec.required &&
            !text(values[spec.key]).trim() &&
            typeof values[spec.key] !== 'boolean'
          )
            issue(spec.key, t('materials.required'));
          if (
            spec.type === 'number' &&
            (spec.required || text(values[spec.key]).trim()) &&
            !/^\d+$/.test(text(values[spec.key]))
          )
            issue(spec.key, t('materials.integer'));
          if (
            spec.type === 'decimal' &&
            text(values[spec.key]) &&
            !/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/.test(text(values[spec.key]))
          )
            issue(spec.key, t('materials.decimal'));
          if (
            kind === 'unitRules' &&
            spec.key === 'variancePercent' &&
            text(values[spec.key]) &&
            Number(values[spec.key]) > 100
          )
            issue(spec.key, t('materials.varianceRange'));
        }
        if (kind === 'templates') {
          const rows = values.fields as Attribute[];
          for (const [i, attr] of rows.entries()) {
            if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(attr.key))
              issue(`fields.${i}.key`, t('materials.attributeKeyFormat'));
            if (!attr.title.trim())
              issue(`fields.${i}.title`, t('materials.required'));
            if (attr.type === 'option' && !attr.options?.length)
              issue(`fields.${i}.options`, t('materials.required'));
          }
          if (new Set(rows.map((v) => v.key)).size !== rows.length)
            issue('fields', t('materials.duplicateAttribute'));
        }
      }),
    [kind, record, t, visibleFields],
  );
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  });
  const values = useWatch({ control: form.control }),
    busy = form.formState.isSubmitting || creating;
  const selectedIds = [
      ...new Set([
        ...referenceIds(values),
        ...(kind === 'warehouses' && !record
          ? [urlSubjectId, currentCompany?.id ?? ''].filter(Boolean)
          : []),
      ]),
    ],
    options = useMaterialOptions(kind, '', selectedIds);
  useEffect(() => {
    if (
      kind !== 'warehouses' ||
      record ||
      form.getValues('subjectId') ||
      form.getFieldState('subjectId').isDirty
    )
      return;
    const companies = options.data?.data.orgSubjects;
    const choices = companies?.rows.filter((c) => c.status === 'active') ?? [];
    const preferred =
      (urlSubjectId && choices.some((c) => c.id === urlSubjectId)
        ? urlSubjectId
        : '') ||
      (currentCompany?.id && choices.some((c) => c.id === currentCompany.id)
        ? currentCompany.id
        : '') ||
      (!companies?.truncated && choices.length === 1 ? choices[0].id : '');
    if (preferred)
      form.setValue('subjectId', preferred, { shouldDirty: false });
  }, [kind, record, form, options.data, urlSubjectId, currentCompany?.id]);
  useEffect(() => {
    if (
      kind !== 'warehouses' ||
      record ||
      form.getValues('capacityUnitId') ||
      form.getFieldState('capacityUnitId').isDirty
    )
      return;
    const unitList = options.data?.data.units?.rows ?? [];
    const ton = unitList.find(
      (u) =>
        u.status === 'active' &&
        (/^(吨|吨位|公吨|t|ton|tonne)$/i.test(u.name.trim()) ||
          /^(t|ton|tonne)$/i.test((u.code ?? '').trim())),
    );
    if (ton) form.setValue('capacityUnitId', ton.id, { shouldDirty: false });
  }, [kind, record, form, options.data]);
  const activeFieldQuery = activeSearchField
    ? (fieldQuery[activeSearchField] ?? '').trim()
    : '';
  const activeFieldSpec = fields[kind].find(
    (spec) => spec.key === activeSearchField,
  );
  const activeFieldSource = activeFieldSpec?.source ?? text(values.targetKind);
  const activeFieldTruncated = Boolean(
    activeFieldSource && options.data?.data[activeFieldSource]?.truncated,
  );
  const remoteOptions = useMaterialOptions(
    kind,
    activeFieldQuery,
    selectedIds,
    Boolean(activeFieldQuery && activeFieldTruncated),
  );
  const names = options.data?.data.names?.rows ?? [],
    standard = names.find((v) => v.id === values.materialNameId),
    template = options.data?.data.templates?.rows.find(
      (v) => v.id === standard?.templateId,
    );
  const sameName = record?.materialNameId === values.materialNameId;
  const canReadName = useMaterialCan('names', 'read');
  const newParent = useMaterialRecord(
    'names',
    kind === 'skus' &&
      !sameName &&
      standard?.product &&
      canReadName.can &&
      values.managementMode === 'stock' &&
      pageFields.visible('materials.sku', 'futuresSymbol')
      ? standard.id
      : undefined,
  );
  const product =
    kind === 'names'
      ? record?.futuresSymbol
      : kind === 'skus' && values.managementMode === 'stock'
        ? sameName
          ? record?.futuresSymbol
          : standard?.product
            ? {
                value: 'INHERIT',
                parent: newParent.data?.data.futuresSymbol?.effective,
                effective: null,
                fromName: true,
              }
            : undefined
        : undefined;
  const showFutures =
    !!product &&
    pageFields.visible('materials.' + materialResources[kind], 'futuresSymbol');
  const fieldKey =
    'benchmark_' + (kind === 'skus' ? text(values.materialNameId) : 'name');
  const selectedSymbol = text(values[fieldKey]) || product?.value;
  const proposedUnitText = text(sourceRequest?.proposedUnit).trim();
  const unitRows = options.data?.data.units?.rows;
  useEffect(() => {
    if (kind !== 'skus' || record || !proposedUnitText || !unitRows?.length)
      return;
    if (form.formState.dirtyFields.baseUnitId) return;
    if (text(form.getValues('baseUnitId'))) return;
    const target = proposedUnitText.toLowerCase();
    const matched = unitRows.find(
      (unit) =>
        unit.status === 'active' &&
        (unit.name.trim().toLowerCase() === target ||
          unit.code.trim().toLowerCase() === target),
    );
    if (matched) {
      form.setValue('baseUnitId', matched.id, { shouldDirty: false });
    }
  }, [kind, record, proposedUnitText, unitRows, form]);
  const simple = standard && !standard.templateId;
  const attrs: Attribute[] = simple
      ? [
          {
            key: 'specification',
            title: t('materials.flow.specification'),
            type: 'text',
            identity: true,
            required: false,
          },
        ]
      : ((template?.fields ?? []) as Attribute[]),
    attrValues = (values.attributeValues ?? {}) as Record<string, string>,
    templateRows = (values.fields ?? []) as Attribute[];
  const requestedName =
    text(sourceRequest?.requestedName) || text(sourceRequest?.name);
  const sourceSpec = text(sourceRequest?.specification).trim();
  const sourceKey =
    attrs.length === 1 && attrs[0]?.type === 'text' ? attrs[0].key : undefined;
  useEffect(() => {
    if (
      !requestedName ||
      !options.data ||
      form.getValues('materialNameId') ||
      form.formState.dirtyFields.materialNameId
    )
      return;
    const exact = options.data.data.names?.rows.filter(
      (v) => v.status === 'active' && v.name.trim() === requestedName.trim(),
    );
    if (exact?.length === 1) form.setValue('materialNameId', exact[0].id);
  }, [form, options.data, requestedName]);
  const initializedSpecRef = useRef('');
  useEffect(() => {
    if (!sourceSpec || !sourceKey || sourceSpec.length > 1000) return;
    const attrs = form.getValues('attributeValues') as Record<string, string>;
    const selected = text(form.getValues('materialNameId'));
    if (initializedSpecRef.current === selected) return;
    initializedSpecRef.current = selected;
    if (!attrs[sourceKey])
      form.setValue('attributeValues.' + sourceKey, sourceSpec, {
        shouldDirty: false,
      });
  }, [form, sourceKey, sourceSpec, values.materialNameId]);
  const suggestedCode = useMaterialNameCode(
      text(values.name),
      kind === 'names' && !record,
    ),
    autoCodeRef = useRef('');
  const suggested =
    kind === 'names' && !record ? suggestedCode.data?.data.code : undefined;
  useEffect(() => {
    if (!suggested) return;
    if (form.formState.dirtyFields.code) return;
    const current = text(form.getValues('code'));
    // Keep the code in sync with the name only while the field still holds the
    // generated value; once the user edits or clears it, leave it alone.
    if (current !== autoCodeRef.current) return;
    autoCodeRef.current = suggested;
    if (current !== suggested)
      form.setValue('code', suggested, { shouldDirty: false });
  }, [suggested, form, values.code]);
  useEffect(() => onBusy(busy), [busy, onBusy]);
  useEffect(
    () => onDirty(form.formState.isDirty || Boolean(quick)),
    [form.formState.isDirty, quick, onDirty],
  );
  const errorFor = (path: string) => {
    let current: unknown = form.formState.errors;
    for (const key of path.split('.'))
      current =
        typeof current === 'object' && current !== null
          ? Reflect.get(current, key)
          : undefined;
    return typeof current === 'object' && current !== null
      ? text(Reflect.get(current, 'message'))
      : undefined;
  };
  const set = (key: string, value: unknown) =>
    form.setValue(key, value, {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
  const send = form.handleSubmit(
    async (submitted) => {
      setError(undefined);
      try {
        const payload: Record<string, unknown> = {};
        if (
          showFutures &&
          product &&
          selectedSymbol &&
          selectedSymbol !== product.value
        ) {
          if (selectedSymbol === 'SELECT') {
            form.setError(fieldKey, {
              type: 'required',
              message: t('materials.futures.select'),
            });
            return;
          }
          payload.futuresSymbol = selectedSymbol;
        }
        for (const key of [
          'name',
          'code',
          'notes',
          ...visibleFields.map((v) => v.key),
          ...(kind === 'templates'
            ? ['fields']
            : kind === 'skus'
              ? ['attributeValues']
              : []),
        ]) {
          if (active && !['name', 'notes'].includes(key)) continue;
          if (
            addressField(key) &&
            !pageFields.writable('materials.warehouse', key)
          )
            continue;
          if (capacityField(key)) continue;
          let value = submitted[key];
          const spec = fields[kind].find((v) => v.key === key);
          if (spec?.type === 'number') value = Number(value);
          if (spec?.type === 'ref' && !value) value = null;
          if (key === 'code' && !value) continue;
          if (key === 'name' && kind === 'tagLinks' && !text(value).trim())
            continue;
          if (key === 'attributeValues' && simple) {
            const attrs = { ...(value as Record<string, string>) };
            if (attrs.specification !== undefined) {
              attrs.specification = attrs.specification.trim();
              if (!attrs.specification) delete attrs.specification;
            }
            value = attrs;
          }
          if (key === 'fields')
            value = (value as Attribute[]).map((field) => ({
              ...field,
              ...(field.type === 'option'
                ? {
                    options: (field.options ?? [])
                      .map((option) => option.trim())
                      .filter(Boolean),
                  }
                : {}),
            }));
          payload[key] = value;
        }
        if (
          kind === 'warehouses' &&
          visibleFields.some((spec) => capacityField(spec.key))
        ) {
          const cap = text(submitted.capacity).trim();
          if (cap) {
            payload.capacity = cap;
            payload.capacityUnitId = text(submitted.capacityUnitId) || null;
            payload.warnPercent = text(submitted.warnPercent).trim()
              ? Number(submitted.warnPercent)
              : 80;
          } else if (record) {
            payload.capacity = null;
            payload.capacityUnitId = null;
            payload.warnPercent = null;
          }
        }
        if (record) {
          payload.version = record.version;
          payload.reason = submitted.reason;
        }
        if (sourceRequestId) payload.requestId = sourceRequestId;
        const response = await api.request<{ data: Row }>({
          path: `materials/${kind}${record ? `/${record.id}` : ''}`,
          method: record ? 'PATCH' : 'POST',
          json: payload,
        });
        await refresh(response.data, kind);
        toaster.show({
          type: 'success',
          title: t('materials.saved', { name: response.data.name }),
        });
        onBusy(false);
        await exit(true, !record ? response.data.id : undefined);
      } catch (e) {
        setError(e);
        if (e instanceof ApiClientError) {
          setConflict(
            Boolean(record) &&
              e.status === 409 &&
              !e.reason?.endsWith('_EXISTS'),
          );
          setGone(e.status === 404);
          const payload = e.payload as {
            error?: {
              fieldViolations?: { field: string }[];
              details?: { fieldViolations?: { field: string }[] }[];
            };
          };
          const violations =
            payload.error?.fieldViolations ??
            payload.error?.details?.flatMap((v) => v.fieldViolations ?? []) ??
            [];
          for (const [i, v] of violations.entries())
            form.setError(
              v.field,
              { message: message(e) },
              { shouldFocus: i === 0 },
            );
        }
      }
    },
    () =>
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>('#material-form [aria-invalid=true]')
          ?.focus();
      }),
  );
  const bound = (
    key: string,
    type = 'text',
    required = false,
    disabled = false,
  ) => (
    <Controller
      key={key}
      name={key}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field className='min-w-0' data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={`material-form-${key}`}>
            {key === 'name' && kind === 'skus'
              ? t('materials.entry.name')
              : t(`materials.fields.${key}`)}
            {required ? (
              <span aria-hidden='true' className='text-destructive'>
                {' '}
                *
              </span>
            ) : null}
          </FieldLabel>
          {type === 'textarea' ? (
            <Textarea
              {...field}
              value={text(field.value)}
              id={`material-form-${key}`}
              disabled={busy || disabled}
              maxLength={key === 'reason' ? 1000 : 6000}
              aria-invalid={fieldState.invalid}
              aria-required={required}
            />
          ) : (
            <Input
              {...field}
              value={text(field.value)}
              id={`material-form-${key}`}
              disabled={busy || disabled}
              placeholder={
                key === 'name' && kind === 'skus'
                  ? t('materials.entry.nameHint')
                  : key === 'name' && kind === 'tagLinks'
                    ? t('materials.tagLinkAutoName')
                    : undefined
              }
              inputMode={
                type === 'number'
                  ? 'numeric'
                  : type === 'decimal'
                    ? 'decimal'
                    : undefined
              }
              maxLength={
                key === 'name'
                  ? 200
                  : key === 'code'
                    ? 64
                    : addressField(key)
                      ? 80
                      : 1000
              }
              aria-invalid={fieldState.invalid}
              aria-required={required}
            />
          )}
          {key === 'code' ? (
            <FieldDescription>
              {t(
                kind === 'names'
                  ? 'materials.autoCodeName'
                  : 'materials.autoCode',
              )}
            </FieldDescription>
          ) : null}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
  const [more, setMore] = useState(Boolean(defaults.notes));
  const showMore = more || Boolean(errorFor('code') || errorFor('notes'));
  const inheritName = (next: string) => {
    if (
      !text(values.name).trim() ||
      (!record && text(values.name) === standard?.name)
    )
      set('name', next);
  };

  const buttons = (
    <div className='mt-6 flex flex-wrap justify-end gap-2'>
      <Button
        type='button'
        variant='outline'
        disabled={busy}
        onClick={() => void exit()}
      >
        {t('materials.cancel')}
      </Button>
      <Button
        type='submit'
        form='material-form'
        disabled={
          busy ||
          Boolean(quick) ||
          gone ||
          options.isError ||
          options.isPending ||
          conflict
        }
      >
        {t(
          busy
            ? 'materials.saving'
            : record
              ? 'materials.save'
              : governed.includes(kind)
                ? 'materials.flow.saveDraft'
                : 'materials.createAction',
        )}
      </Button>
    </div>
  );
  return (
    <>
      <form
        id='material-form'
        noValidate
        onSubmit={(e) => (quick || busy ? e.preventDefault() : void send(e))}
        className='flex min-w-0 flex-col gap-6'
      >
        {sourceRequest && (
          <p className='rounded-md bg-muted p-3 text-sm break-words'>
            {t('materials.flow.original')} ·{' '}
            {[requestedName, sourceSpec, proposedUnitText]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        {error ? <ErrorNotice error={error} /> : null}
        {error instanceof ApiClientError &&
        error.reason === 'MATERIAL_IDENTITY_EXISTS' ? (
          <Button
            type='button'
            variant='outline'
            nativeButton={false}
            render={
              <Link
                target='_blank'
                rel='noreferrer'
                to={{
                  pathname: '/functions/warehouse/materials',
                  search: new URLSearchParams({
                    materialNameId: text(values.materialNameId),
                  }).toString(),
                }}
              />
            }
          >
            {t('materials.findExisting')}
          </Button>
        ) : null}

        {conflict ? (
          <Alert>
            <AlertDescription className='flex flex-col items-start gap-2'>
              {t('materials.keepInput')}
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  if (window.confirm(t('materials.reloadConfirm'))) reload();
                }}
              >
                {t('materials.reload')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        <FieldSet className='min-w-0' disabled={busy || gone}>
          <FieldLegend>{t('materials.basic')}</FieldLegend>
          <FieldGroup className='min-w-0'>
            {kind !== 'skus' &&
              (kind !== 'tagLinks' || Boolean(record)) &&
              bound(
                'name',
                'text',
                kind !== 'tagLinks',
                active && kind === 'references',
              )}
            {kind === 'names' ? (
              <SimilarNameNotice
                name={text(values.name)}
                excludeId={record?.id}
              />
            ) : null}
            {active ? (
              <p className='text-sm text-muted-foreground'>
                {t(
                  kind === 'references'
                    ? 'materials.mappingLocked'
                    : 'materials.identityLocked',
                )}
              </p>
            ) : null}
            {options.isError ? (
              <ErrorNotice
                error={options.error}
                retry={() => void options.refetch()}
              />
            ) : null}
            {options.data &&
            Object.values(options.data.data).some((v) => v.truncated) ? (
              <p className='text-sm text-muted-foreground'>
                {t('materials.optionCap', { limit: 100 })}
              </p>
            ) : null}
            <div
              className={
                kind === 'skus'
                  ? 'grid min-w-0 gap-x-5 gap-y-4 sm:grid-cols-2'
                  : 'flex min-w-0 flex-col gap-4'
              }
            >
              {visibleFields.map((spec) =>
                addressField(spec.key) || capacityField(spec.key) ? null : spec.type ===
                    'select' || spec.type === 'ref' ? (
                  <Controller
                    key={spec.key}
                    name={spec.key}
                    control={form.control}
                    render={({ field, fieldState }) => {
                      const source = spec.source ?? text(values.targetKind);
                      const term = (fieldQuery[spec.key] ?? '').trim();
                      const useRemote =
                        spec.type === 'ref' &&
                        activeSearchField === spec.key &&
                        Boolean(term) &&
                        Boolean(options.data?.data[source]?.truncated);
                      let rows =
                        (useRemote
                          ? remoteOptions.data?.data[source]?.rows
                          : undefined) ??
                        options.data?.data[source]?.rows ??
                        [];
                      if (spec.key === 'responsiblePositionId') {
                        const units =
                          options.data?.data.orgUnits?.rows.filter(
                            (v) => v.subjectId === values.subjectId,
                          ) ?? [];
                        rows = rows.filter((v) =>
                          units.some((unit) => unit.id === v.unitId),
                        );
                      }
                      if (spec.key === 'tagId' && kind === 'tagLinks') {
                        const tk = text(values.targetKind);
                        if (tk === 'names' || tk === 'skus') {
                          rows = rows.filter(
                            (v) =>
                              v.id === field.value ||
                              !v.appliesTo ||
                              v.appliesTo === 'both' ||
                              v.appliesTo === tk,
                          );
                        }
                      }
                      const termLower = term.toLowerCase();
                      const filteredRows =
                        spec.type === 'ref' && termLower && !useRemote
                          ? rows.filter(
                              (v) =>
                                v.id === field.value ||
                                v.name.toLowerCase().includes(termLower) ||
                                (v.code ?? '')
                                  .toLowerCase()
                                  .includes(termLower),
                            )
                          : rows;
                      const items = [
                        { value: '', label: t('materials.choose') },
                        ...(spec.choices
                          ? spec.choices.map((value) => ({
                              value,
                              label: t(`materials.enums.${value}`),
                            }))
                          : filteredRows
                              .filter(
                                (v) =>
                                  v.id !== record?.id &&
                                  (v.status === 'active' ||
                                    v.id === field.value),
                              )
                              .map((v) => ({
                                value: v.id,
                                label: `${v.name} · ${v.code ?? ''}${v.status === 'active' ? '' : ` (${t('materials.unavailable')})`}`,
                              }))),
                      ];
                      if (
                        text(field.value) &&
                        !items.some((v) => v.value === field.value)
                      )
                        items.push({
                          value: text(field.value),
                          label: t('materials.unavailable'),
                        });
                      const fieldDisabled =
                        busy ||
                        active ||
                        (Boolean(record) &&
                          spec.key === 'subjectId' &&
                          kind === 'warehouses');
                      return (
                        <Field className='min-w-0' data-invalid={fieldState.invalid}>
                          <FieldLabel htmlFor={`material-form-${spec.key}`}>
                            {t(`materials.fields.${spec.key}`)}
                            {spec.required ? (
                              <span
                                aria-hidden='true'
                                className='text-destructive'
                              >
                                {' '}
                                *
                              </span>
                            ) : null}
                          </FieldLabel>
                          <div className='flex min-w-0 items-center gap-1'>
                            <div className='min-w-0 flex-1'>
                              {' '}
                              <MaterialSelect
                                ref={field.ref}
                                id={`material-form-${spec.key}`}
                                label={t(`materials.fields.${spec.key}`)}
                                value={text(field.value)}
                                items={items}
                                onBlur={field.onBlur}
                                onChange={(value) => {
                                  field.onChange(value);
                                  if (spec.type === 'ref') {
                                    setFieldQuery((old) => ({
                                      ...old,
                                      [spec.key]: '',
                                    }));
                                    setFilterKey('');
                                  }
                                  if (spec.key === 'targetKind') {
                                    set('targetId', '');
                                    if (kind === 'tagLinks') {
                                      const currentTag =
                                        options.data?.data.tags?.rows.find(
                                          (v) => v.id === values.tagId,
                                        );
                                      if (
                                        currentTag &&
                                        currentTag.appliesTo &&
                                        currentTag.appliesTo !== 'both' &&
                                        currentTag.appliesTo !== value
                                      ) {
                                        set('tagId', '');
                                      }
                                    }
                                  }
                                  if (spec.key === 'tagId' && kind === 'tagLinks') {
                                    const pickedTag = rows.find(
                                      (v) => v.id === value,
                                    );
                                    if (
                                      pickedTag &&
                                      (pickedTag.appliesTo === 'names' ||
                                        pickedTag.appliesTo === 'skus') &&
                                      values.targetKind !== pickedTag.appliesTo
                                    ) {
                                      set('targetKind', pickedTag.appliesTo);
                                      set('targetId', '');
                                    }
                                  }
                                  if (spec.key === 'materialNameId') {
                                    inheritName(
                                      rows.find((v) => v.id === value)?.name ??
                                        '',
                                    );
                                    initializedSpecRef.current = '';
                                    set('attributeValues', {});
                                  }

                                  if (
                                    spec.key === 'subjectId' &&
                                    kind === 'warehouses'
                                  )
                                    set('responsiblePositionId', '');
                                }}
                                disabled={fieldDisabled}
                                invalid={fieldState.invalid}
                              />
                            </div>
                            {spec.type === 'ref' &&
                            !fieldDisabled &&
                            (rows.length > 10 ||
                              options.data?.data[source]?.truncated ||
                              term ||
                              filterKey === spec.key) ? (
                              <Button
                                type='button'
                                variant='outline'
                                size='icon'
                                aria-label={t('materials.filterOptions', {
                                  label: t('materials.fields.' + spec.key),
                                })}
                                aria-expanded={filterKey === spec.key}
                                onClick={() => {
                                  const next =
                                    filterKey === spec.key ? '' : spec.key;
                                  setFilterKey(next);
                                  setFieldQuery({});
                                  if (next)
                                    requestAnimationFrame(() =>
                                      document
                                        .getElementById(
                                          'material-option-search-' + next,
                                        )
                                        ?.focus(),
                                    );
                                }}
                              >
                                <Search />
                              </Button>
                            ) : null}
                          </div>
                          {filterKey === spec.key && !fieldDisabled ? (
                            <Input
                              id={`material-option-search-${spec.key}`}
                              aria-label={t('materials.filterOptions', {
                                label: t(`materials.fields.${spec.key}`),
                              })}
                              value={fieldQuery[spec.key] ?? ''}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setActiveSearchField(spec.key);
                                setFieldQuery((current) => ({
                                  ...current,
                                  [spec.key]: nextVal,
                                }));
                              }}
                              placeholder={t('materials.filterOptions', {
                                label: t(`materials.fields.${spec.key}`),
                              })}
                              className='h-8 text-xs'
                              maxLength={200}
                            />
                          ) : null}
                          <FieldError errors={[fieldState.error]} />
                          {kind === 'skus' &&
                            !active &&
                            ['materialNameId', 'baseUnitId'].includes(
                              spec.key,
                            ) &&
                            (!quick || quick === spec.key) && (
                              <QuickReference
                                kind={
                                  spec.key === 'materialNameId'
                                    ? 'names'
                                    : 'units'
                                }
                                initial={
                                  term ||
                                  (spec.key === 'materialNameId'
                                    ? text(values.name)
                                    : proposedUnitText)
                                }
                                active={quick === spec.key}
                                busy={busy}
                                onOpen={(open) =>
                                  setQuick(open ? spec.key : '')
                                }
                                onBusy={setCreating}
                                onCreated={(row) => {
                                  setFieldQuery((current) => ({
                                    ...current,
                                    [spec.key]: '',
                                  }));
                                  set(spec.key, row.id);
                                  if (spec.key === 'materialNameId') {
                                    inheritName(row.name);
                                    initializedSpecRef.current = '';
                                    set('attributeValues', {});
                                  }
                                }}
                              />
                            )}
                        </Field>
                      );
                    }}
                  />
                ) : spec.type === 'boolean' ? (
                  <Controller
                    key={spec.key}
                    name={spec.key}
                    control={form.control}
                    render={({ field }) => (
                      <Field orientation='horizontal'>
                        <Checkbox
                          ref={field.ref}
                          id={`material-form-${spec.key}`}
                          checked={field.value === true}
                          onCheckedChange={field.onChange}
                          disabled={busy || active}
                        />
                        <FieldLabel htmlFor={`material-form-${spec.key}`}>
                          {t(`materials.fields.${spec.key}`)}
                        </FieldLabel>
                      </Field>
                    )}
                  />
                ) : (
                  bound(spec.key, spec.type, spec.required, active)
                ),
              )}
              {visibleFields.some((spec) => capacityField(spec.key)) && (
                <fieldset className='min-w-0 space-y-3 border-t pt-4'>
                  <legend className='pr-2 text-sm font-medium'>
                    {t('materials.warehouseCapacity')}
                  </legend>
                  <FieldDescription>
                    {t('materials.warehouseCapacityHint')}
                  </FieldDescription>
                  <div className='grid min-w-0 gap-4 sm:grid-cols-3'>
                    {visibleFields.some((spec) => spec.key === 'capacity') && (
                      <div className='min-w-0'>
                        {bound('capacity', 'decimal', false, active)}
                      </div>
                    )}
                    {visibleFields.some(
                      (spec) => spec.key === 'capacityUnitId',
                    ) && (
                      <div className='min-w-0'>
                        <Controller
                          name='capacityUnitId'
                          control={form.control}
                          render={({ field, fieldState }) => {
                            const unitItems = [
                              { value: '', label: t('materials.choose') },
                              ...(options.data?.data.units?.rows ?? [])
                                .filter(
                                  (u) =>
                                    u.status === 'active' ||
                                    u.id === field.value,
                                )
                                .map((u) => ({
                                  value: u.id,
                                  label: `${u.name} · ${u.code ?? ''}`,
                                })),
                            ];
                            return (
                              <Field
                                className='min-w-0'
                                data-invalid={fieldState.invalid}
                              >
                                <FieldLabel htmlFor='material-form-capacityUnitId'>
                                  {t('materials.fields.capacityUnitId')}
                                  {text(values.capacity).trim() ? (
                                    <span
                                      aria-hidden='true'
                                      className='text-destructive'
                                    >
                                      {' '}
                                      *
                                    </span>
                                  ) : null}
                                </FieldLabel>
                                <MaterialSelect
                                  ref={field.ref}
                                  id='material-form-capacityUnitId'
                                  label={t('materials.fields.capacityUnitId')}
                                  value={text(field.value)}
                                  items={unitItems}
                                  onBlur={field.onBlur}
                                  onChange={field.onChange}
                                  disabled={busy || active}
                                  invalid={fieldState.invalid}
                                />
                                <FieldError errors={[fieldState.error]} />
                              </Field>
                            );
                          }}
                        />
                      </div>
                    )}
                    {visibleFields.some(
                      (spec) => spec.key === 'warnPercent',
                    ) && (
                      <div className='min-w-0'>
                        {bound('warnPercent', 'number', false, active)}
                      </div>
                    )}
                  </div>
                </fieldset>
              )}
              {visibleFields.some((spec) => addressField(spec.key)) && (
                <fieldset className='min-w-0 space-y-3 border-t pt-4'>
                  <legend className='pr-2 text-sm font-medium'>
                    {t('materials.warehouseAddress')}
                  </legend>
                  <FieldDescription>
                    {t('materials.warehouseAddressHint')}
                  </FieldDescription>
                  <div className='grid min-w-0 gap-4 sm:grid-cols-3'>
                    {visibleFields
                      .filter((spec) => addressField(spec.key))
                      .map(({ key }) => (
                        <div
                          key={key}
                          className={
                            key === 'addressStreet'
                              ? 'min-w-0 sm:col-span-3'
                              : 'min-w-0'
                          }
                        >
                          {bound(
                            key,
                            'text',
                            warehouseAddressParts(values).some(Boolean),
                            active ||
                              !pageFields.writable('materials.warehouse', key),
                          )}
                        </div>
                      ))}
                  </div>
                </fieldset>
              )}
              {kind === 'skus' && bound('name', 'text', true)}
            </div>
            {kind === 'unitRules' &&
              !!values.numerator &&
              !!values.denominator && (
                <FieldDescription>
                  {t('materials.entry.convert', {
                    numerator: text(values.numerator),
                    denominator: text(values.denominator),
                  })}
                </FieldDescription>
              )}
            {showFutures && product && selectedSymbol && (
              <FuturesFields
                key={fieldKey}
                info={product}
                sku={kind === 'skus'}
                value={selectedSymbol}
                change={(v) => {
                  form.clearErrors(fieldKey);
                  set(fieldKey, v);
                }}
                busy={
                  busy ||
                  !pageFields.writable(
                    'materials.' + materialResources[kind],
                    'futuresSymbol',
                  )
                }
                error={errorFor(fieldKey)}
              />
            )}

            <PurchaseReferenceNotice
              domain='materials'
              kind={kind}
              id={record?.id}
              busy={busy}
            />
          </FieldGroup>
        </FieldSet>
        {kind === 'skus' && (standard || errorFor('attributeValues')) ? (
          <FieldSet className='min-w-0' disabled={busy || active}>
            {!simple && <FieldLegend>{t('materials.attributes')}</FieldLegend>}
            {!simple && (
              <FieldDescription>
                {t('materials.attributesHelp')}
              </FieldDescription>
            )}
            {attrs.length ? (
              attrs.map((attr) => (
                <Field
                  key={attr.key}
                  data-invalid={Boolean(
                    errorFor(`attributeValues.${attr.key}`),
                  )}
                >
                  <FieldLabel htmlFor={`material-attr-${attr.key}`}>
                    {attr.title}
                    {attr.unit ? ` (${attr.unit})` : ''}
                    {attr.required ? ' *' : ''}
                  </FieldLabel>
                  {attr.type === 'option' ? (
                    <MaterialSelect
                      id={`material-attr-${attr.key}`}
                      ref={form.register(`attributeValues.${attr.key}`).ref}
                      label={attr.title}
                      value={attrValues[attr.key] ?? ''}
                      items={[
                        { value: '', label: t('materials.choose') },
                        ...(attr.options ?? []).map((value) => ({
                          value,
                          label: value,
                        })),
                      ]}
                      onChange={(value) =>
                        set('attributeValues', {
                          ...attrValues,
                          [attr.key]: value,
                        })
                      }
                      disabled={busy || active}
                    />
                  ) : (
                    <Input
                      id={`material-attr-${attr.key}`}
                      {...form.register(`attributeValues.${attr.key}`)}
                      aria-required={attr.required}
                      value={attrValues[attr.key] ?? ''}
                      inputMode={attr.type === 'number' ? 'decimal' : undefined}
                      disabled={busy || active}
                      aria-invalid={Boolean(
                        errorFor(`attributeValues.${attr.key}`),
                      )}
                      onChange={(e) =>
                        set('attributeValues', {
                          ...attrValues,
                          [attr.key]: e.target.value,
                        })
                      }
                    />
                  )}
                  <FieldError>
                    {errorFor(`attributeValues.${attr.key}`)}
                  </FieldError>
                </Field>
              ))
            ) : (
              <p className='text-sm text-muted-foreground'>
                {t(
                  standard
                    ? 'materials.noAttributes'
                    : 'materials.flow.chooseName',
                )}
              </p>
            )}
            <FieldError>{errorFor('attributeValues')}</FieldError>
          </FieldSet>
        ) : null}
        {kind === 'templates' ? (
          <FieldSet className='min-w-0' disabled={busy}>
            <FieldLegend>{t('materials.templateFields')}</FieldLegend>
            <FieldDescription>{t('materials.templateHelp')}</FieldDescription>
            {templateRows.map((attr, index) => {
              const change = (key: keyof Attribute, value: unknown) =>
                set(
                  'fields',
                  templateRows.map((v, i) =>
                    i === index ? { ...v, [key]: value } : v,
                  ),
                );
              return (
                <div
                  key={templateRowKeys[index]}
                  className='flex flex-col gap-4 rounded-lg border p-4'
                >
                  <div className='flex items-center justify-between'>
                    <span className='font-medium'>
                      {t('materials.attributeRow', { index: index + 1 })}
                    </span>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('materials.removeAttribute', {
                        index: index + 1,
                      })}
                      onClick={() => {
                        setTemplateRowKeys((keys) =>
                          keys.filter((_, i) => i !== index),
                        );
                        set(
                          'fields',
                          templateRows.filter((_, i) => i !== index),
                        );
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  {(['key', 'title', 'unit'] as const)
                    .filter((key) =>
                      pageFields.visible('materials.template', key),
                    )
                    .map((key) => (
                      <Field
                        key={key}
                        data-invalid={Boolean(
                          errorFor(`fields.${index}.${key}`),
                        )}
                      >
                        <FieldLabel htmlFor={`attribute-${index}-${key}`}>
                          {t(`materials.attribute.${key}`)}
                          {key !== 'unit' ? (
                            <span
                              aria-hidden='true'
                              className='text-destructive'
                            >
                              {' '}
                              *
                            </span>
                          ) : null}
                        </FieldLabel>
                        <Input
                          id={`attribute-${index}-${key}`}
                          {...form.register(`fields.${index}.${key}`)}
                          aria-required={key !== 'unit'}
                          value={attr[key] ?? ''}
                          onChange={(e) => change(key, e.target.value)}
                          aria-invalid={Boolean(
                            errorFor(`fields.${index}.${key}`),
                          )}
                        />
                        <FieldError>
                          {errorFor(`fields.${index}.${key}`)}
                        </FieldError>
                      </Field>
                    ))}
                  {pageFields.visible('materials.template', 'type') && (
                    <Field>
                      <FieldLabel htmlFor={`attribute-${index}-type`}>
                        {t('materials.attribute.type')}
                      </FieldLabel>
                      <MaterialSelect
                        id={`attribute-${index}-type`}
                        label={t('materials.attribute.type')}
                        value={attr.type}
                        items={['text', 'number', 'option'].map((value) => ({
                          value,
                          label: t(`materials.enums.${value}`),
                        }))}
                        onChange={(v) => change('type', v)}
                      />
                    </Field>
                  )}
                  {(['required', 'identity'] as const)
                    .filter((key) =>
                      pageFields.visible('materials.template', key),
                    )
                    .map((key) => (
                      <Field key={key} orientation='horizontal'>
                        <Checkbox
                          id={`attribute-${index}-${key}`}
                          checked={attr[key]}
                          onCheckedChange={(v) => change(key, v)}
                        />
                        <FieldLabel htmlFor={`attribute-${index}-${key}`}>
                          {t(`materials.attribute.${key}`)}
                        </FieldLabel>
                      </Field>
                    ))}
                  {attr.type === 'option' ? (
                    <Field>
                      <FieldLabel htmlFor={`attribute-${index}-options`}>
                        {t('materials.attribute.options')}
                      </FieldLabel>
                      <Textarea
                        id={`attribute-${index}-options`}
                        ref={form.register(`fields.${index}.options`).ref}
                        aria-required
                        aria-invalid={Boolean(
                          errorFor(`fields.${index}.options`),
                        )}
                        value={(attr.options ?? []).join('\n')}
                        onChange={(e) =>
                          change('options', e.target.value.split('\n'))
                        }
                      />
                      <FieldDescription>
                        {t('materials.onePerLine')}
                      </FieldDescription>
                      <FieldError>
                        {errorFor(`fields.${index}.options`)}
                      </FieldError>
                    </Field>
                  ) : null}
                </div>
              );
            })}
            <FieldError>{errorFor('fields')}</FieldError>
            <Button
              type='button'
              variant='outline'
              disabled={templateRows.length >= 50}
              onClick={() => {
                setTemplateRowKeys((keys) => [...keys, randomId()]);
                set('fields', [
                  ...templateRows,
                  {
                    key: 'attr_' + randomId().slice(0, 8),
                    title: '',
                    type: 'text',
                    required: false,
                    identity: true,
                  },
                ]);
              }}
            >
              <Plus />
              {t('materials.addAttribute')}
            </Button>
          </FieldSet>
        ) : null}
        <Collapsible
          className='min-w-0 rounded-lg border px-4 py-3'
          open={showMore}
          onOpenChange={setMore}
        >
          <CollapsibleTrigger className='flex w-full cursor-pointer items-center justify-between text-sm font-medium text-muted-foreground'>
            {t(record ? 'materials.entry.moreEdit' : 'materials.entry.more')}
            <span aria-hidden='true'>{showMore ? '−' : '+'}</span>
          </CollapsibleTrigger>
          <CollapsibleContent keepMounted>
            <FieldSet className='mt-4 min-w-0' disabled={busy || gone}>
              {kind === 'tagLinks' && !record
                ? bound('name', 'text', false, false)
                : null}
              {bound(
                'code',
                'text',
                false,
                Boolean(record && record.status !== 'draft'),
              )}

              {bound('notes', 'textarea')}
            </FieldSet>
          </CollapsibleContent>
        </Collapsible>
        {record ? bound('reason', 'textarea', true, gone) : null}
      </form>
      {large.includes(kind)
        ? buttons
        : footer
          ? createPortal(buttons, footer)
          : null}
    </>
  );
}
