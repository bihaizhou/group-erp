import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Pencil, Plus, RefreshCw, Wrench } from 'lucide-react';
import { businessDate } from '#lib/business-date';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { nativeSelectClass } from '#components/native-controls';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '#components/ui/empty';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { useProductionAccess } from './access.js';
import { ReadOnlyNotice } from '#components/read-only-notice';
import type {
  EquipmentCriticality,
  EquipmentStatus,
  MaintenanceStatus,
  ProductionEquipment,
  ProductionMaintenanceOrder,
  ProductionOptions,
} from './model.js';

type OptionsResult = { data: ProductionOptions };
type EquipmentResult = { data: { equipment: ProductionEquipment[] } };
type OrdersResult = { data: { orders: ProductionMaintenanceOrder[] } };

const equipmentStatusTone = (status: EquipmentStatus) =>
  status === 'active'
    ? 'success'
    : status === 'maintenance'
      ? 'warning'
      : 'neutral';

const criticalityTone = (criticality: EquipmentCriticality) =>
  criticality === 'high'
    ? 'warning'
    : criticality === 'normal'
      ? 'info'
      : 'neutral';

const orderStatusTone = (status: MaintenanceStatus) =>
  status === 'completed'
    ? 'success'
    : status === 'in_progress'
      ? 'info'
      : status === 'reported'
        ? 'warning'
        : 'neutral';

const suggestEquipmentCode = () =>
  `EQ-${businessDate().replace(/-/g, '')}-${Math.floor(Math.random() * 0xfff)
    .toString(16)
    .toUpperCase()
    .padStart(3, '0')}`;

export default function ProductionEquipmentPage() {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const access = useProductionAccess();
  const { can: canViewAssets } = useCan({
    resource: { type: 'page', id: 'people-assets' },
    action: 'access',
  });
  const pageFields = usePageFieldVisibility('production-equipment');
  const showField = (field: string) =>
    pageFields.visible('production.equipment', field);
  const equipmentColumnCount =
    1 +
    (canViewAssets ? 1 : 0) +
    (access.canManage ? 1 : 0) +
    ['name', 'criticality', 'status'].filter(showField).length;
  const [params] = useSearchParams();
  const urlSubjectId = params.get('subjectId') ?? '';
  const urlUnitId = params.get('unitId') ?? '';
  const urlTab = params.get('tab');
  const urlEquipmentId = params.get('equipmentId') ?? '';
  const urlDescription = params.get('description') ?? '';
  const [activeTab, setActiveTab] = useState<'equipment' | 'orders'>(() =>
    urlTab === 'orders' ? 'orders' : 'equipment',
  );
  const [unitId, setUnitId] = useState(() => urlUnitId);
  const [code, setCode] = useState(suggestEquipmentCode);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [criticality, setCriticality] =
    useState<EquipmentCriticality>('normal');
  const [assetId, setAssetId] = useState('');
  const [equipmentId, setEquipmentId] = useState(() => urlEquipmentId);
  const [orderType, setOrderType] = useState<
    'repair' | 'preventive' | 'inspection'
  >('repair');
  const [priority, setPriority] = useState<'high' | 'normal' | 'low'>('normal');
  const [description, setDescription] = useState(() => urlDescription);
  const [assigneeName, setAssigneeName] = useState('');
  const [assigneeTouched, setAssigneeTouched] = useState(false);
  const [editingEquipment, setEditingEquipment] =
    useState<ProductionEquipment | null>(null);
  const [editForm, setEditForm] = useState<{
    name: string;
    category: string;
    criticality: EquipmentCriticality;
    status: EquipmentStatus;
    location: string;
    assetId: string;
    notes: string;
  }>({
    name: '',
    category: '',
    criticality: 'normal',
    status: 'active',
    location: '',
    assetId: '',
    notes: '',
  });
  const [completingOrder, setCompletingOrder] =
    useState<ProductionMaintenanceOrder | null>(null);
  const [completeCause, setCompleteCause] = useState('');
  const [completeSolution, setCompleteSolution] = useState('');
  const [completeDowntimeMinutes, setCompleteDowntimeMinutes] = useState('0');

  const accountContext = useQuery({
    retry: false,
    staleTime: 300_000,
    queryKey: ['account-context-self'],
    queryFn: ({ signal }) =>
      api.request<{
        data?: {
          employee?: { name?: string | null } | null;
          user?: { name?: string | null } | null;
        };
      }>({ path: 'account/context', signal }),
  });
  const defaultAssigneeName =
    accountContext.data?.data?.employee?.name ||
    accountContext.data?.data?.user?.name ||
    '';
  const effectiveAssigneeName = assigneeTouched
    ? assigneeName
    : assigneeName || defaultAssigneeName;
  const options = useQuery({
    retry: false,
    queryKey: ['production-options'],
    queryFn: ({ signal }) =>
      api.request<OptionsResult>({ path: 'production/options', signal }),
  });
  const units = (options.data?.data.units ?? []).filter(
    (u) => !urlSubjectId || u.subjectId === urlSubjectId,
  );
  const selectedUnit = units.some((u) => u.id === unitId)
    ? unitId
    : (units[0]?.id ?? '');
  const selectedUnitSubjectId =
    units.find((u) => u.id === selectedUnit)?.subjectId ?? urlSubjectId;
  const assets = useQuery({
    retry: false,
    enabled: Boolean(selectedUnitSubjectId) && canViewAssets,
    queryKey: ['production-equipment-assets', selectedUnitSubjectId],
    queryFn: async ({ signal }) => {
      try {
        const res = await api.request<{
          data: {
            id: string;
            code: string;
            name: string;
            category?: string | null;
            status: string;
          }[];
        }>({
          path: 'assets',
          query: { subjectId: selectedUnitSubjectId, pageSize: 100 },
          signal,
        });
        return (res.data ?? []).filter((a) => a.status !== 'scrapped');
      } catch {
        return [];
      }
    },
  });
  const assetOptions = assets.data ?? [];
  const equipment = useQuery({
    retry: false,
    enabled: Boolean(selectedUnit),
    queryKey: ['production-equipment', selectedUnit],
    queryFn: ({ signal }) =>
      api.request<EquipmentResult>({
        path: 'production/equipment',
        query: { unitId: selectedUnit },
        signal,
      }),
  });
  const orders = useQuery({
    retry: false,
    enabled: Boolean(selectedUnit),
    queryKey: ['production-maintenance', selectedUnit],
    queryFn: ({ signal }) =>
      api.request<OrdersResult>({
        path: 'production/maintenance-orders',
        query: { unitId: selectedUnit },
        signal,
      }),
  });
  const equipmentRows = equipment.data?.data.equipment ?? [];
  const orderRows = orders.data?.data.orders ?? [];
  const effectiveEquipmentId = equipmentRows.some(
    (row) => row.id === equipmentId,
  )
    ? equipmentId
    : (equipmentRows[0]?.id ?? '');

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['production-equipment'] });
    void queryClient.invalidateQueries({
      queryKey: ['production-maintenance'],
    });
  };
  const createEquipment = useMutation({
    retry: false,
    mutationFn: () =>
      api.request<{ data: ProductionEquipment }>({
        path: 'production/equipment',
        method: 'POST',
        json: {
          unitId: selectedUnit,
          code: code.trim(),
          name: name.trim(),
          category: category.trim() || null,
          criticality,
          assetId: assetId || null,
        },
      }),
    onSuccess: () => {
      setCode(suggestEquipmentCode());
      setName('');
      setCategory('');
      setAssetId('');
      toaster.show({ type: 'success', title: t('production.equipmentCreated') });
      refresh();
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error ? error.message : t('production.actionFailed'),
      }),
  });
  const updateEquipment = useMutation({
    retry: false,
    mutationFn: (target: ProductionEquipment) =>
      api.request<{ data: ProductionEquipment }>({
        path: `production/equipment/${target.id}`,
        method: 'PATCH',
        json: {
          name: editForm.name.trim(),
          category: editForm.category.trim() || null,
          criticality: editForm.criticality,
          status: editForm.status,
          location: editForm.location.trim() || null,
          assetId: editForm.assetId || null,
          notes: editForm.notes.trim() || null,
          version: target.version,
        },
      }),
    onSuccess: () => {
      setEditingEquipment(null);
      toaster.show({ type: 'success', title: t('production.equipmentUpdated') });
      refresh();
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error ? error.message : t('production.actionFailed'),
      }),
  });
  const createOrder = useMutation({
    retry: false,
    mutationFn: () =>
      api.request<{ data: ProductionMaintenanceOrder }>({
        path: 'production/maintenance-orders',
        method: 'POST',
        json: {
          unitId: selectedUnit,
          equipmentId: effectiveEquipmentId,
          type: orderType,
          priority,
          description: description.trim(),
          assigneeName: effectiveAssigneeName.trim() || null,
        },
      }),
    onSuccess: () => {
      setDescription('');
      setAssigneeName('');
      setAssigneeTouched(false);
      toaster.show({ type: 'success', title: t('production.orderCreated') });
      refresh();
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error ? error.message : t('production.actionFailed'),
      }),
  });
  const updateOrder = useMutation({
    retry: false,
    mutationFn: (input: {
      order: ProductionMaintenanceOrder;
      status: MaintenanceStatus;
      cause?: string | null;
      solution?: string | null;
      downtimeMinutes?: number;
    }) =>
      api.request<{ data: ProductionMaintenanceOrder }>({
        path: `production/maintenance-orders/${input.order.id}`,
        method: 'PATCH',
        json: {
          status: input.status,
          version: input.order.version,
          ...(input.cause !== undefined ? { cause: input.cause } : {}),
          ...(input.solution !== undefined ? { solution: input.solution } : {}),
          ...(input.downtimeMinutes !== undefined
            ? { downtimeMinutes: input.downtimeMinutes }
            : {}),
        },
      }),
    onSuccess: () => {
      setCompletingOrder(null);
      setCompleteCause('');
      setCompleteSolution('');
      setCompleteDowntimeMinutes('0');
      toaster.show({ type: 'success', title: t('production.orderUpdated') });
      refresh();
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title:
          error instanceof Error ? error.message : t('production.actionFailed'),
      }),
  });
  const openEditEquipment = (row: ProductionEquipment) => {
    setEditingEquipment(row);
    setEditForm({
      name: row.name,
      category: row.category ?? '',
      criticality: row.criticality,
      status: row.status,
      location: row.location ?? '',
      assetId: row.assetId ?? '',
      notes: row.notes ?? '',
    });
  };
  const openCompleteOrder = (order: ProductionMaintenanceOrder) => {
    setCompletingOrder(order);
    setCompleteCause(order.cause ?? '');
    setCompleteSolution(order.solution ?? '');
    setCompleteDowntimeMinutes(String(order.downtimeMinutes || 0));
  };

  return (
    <PageContainer>
      <PageHeader
        title={t('production.equipmentTitle')}
        description={t('production.equipmentDescription')}
        actions={
          <div className='flex flex-wrap items-end gap-2'>
            <label className='grid w-full gap-1 text-sm sm:w-44'>
              <span className='text-muted-foreground'>
                {t('production.equipmentFilter')}
              </span>
              <select
                className={`${nativeSelectClass} w-full sm:w-44`}
                value={selectedUnit}
                onChange={(event) => setUnitId(event.target.value)}
              >
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </select>
            </label>
            {canViewAssets ? (
              <Button
                variant='outline'
                nativeButton={false}
                render={<Link to='/functions/assets' />}
              >
                {t('production.assetLedgerLink')}
                <ArrowUpRight className='ml-1 size-4' />
              </Button>
            ) : null}
            <Button variant='outline' onClick={refresh}>
              <RefreshCw className='mr-1 size-4' />
              {t('production.refresh')}
            </Button>
          </div>
        }
      />
      <ReadOnlyNotice
        canManage={access.canManage}
        canApprove={access.canApprove}
      />

      <Tabs
        className='gap-4'
        value={activeTab}
        onValueChange={(value) =>
          setActiveTab(value === 'orders' ? 'orders' : 'equipment')
        }
      >
        <TabsList>
          <TabsTrigger value='equipment'>
            {t('production.equipmentList')} ({equipmentRows.length})
          </TabsTrigger>
          <TabsTrigger value='orders'>
            {t('production.maintenanceList')} ({orderRows.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value='equipment'>
          <Card>
            <CardHeader>
              <CardTitle className='flex items-center gap-2'>
                <Wrench className='size-4' />
                {t('production.equipmentList')}
              </CardTitle>
              <CardDescription>
                {t('production.equipmentListHint')}
              </CardDescription>
            </CardHeader>
            <div className='space-y-4 px-6 pb-6'>
              <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
                {canViewAssets && assetOptions.length > 0 ? (
                  <label className='space-y-1 text-sm sm:col-span-2 lg:col-span-4'>
                    <span>{t('production.assetLinkAutoFill')}</span>
                    <select
                      className={nativeSelectClass}
                      value={assetId}
                      onChange={(event) => {
                        const nextId = event.target.value;
                        setAssetId(nextId);
                        const picked = assetOptions.find(
                          (item) => item.id === nextId,
                        );
                        if (picked) {
                          setCode(picked.code);
                          setName(picked.name);
                          if (picked.category) setCategory(picked.category);
                        }
                      }}
                    >
                      <option value=''>{t('production.noAssetLink')}</option>
                      {assetOptions.map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {asset.code} · {asset.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className='space-y-1 text-sm'>
                  <span>{t('production.equipmentCode')} *</span>
                  <Input
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                  />
                </label>
                <label className='space-y-1 text-sm'>
                  <span>{t('production.equipmentName')} *</span>
                  <Input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                {showField('category') ? (
                  <label className='space-y-1 text-sm'>
                    <span>{t('production.category')}</span>
                    <Input
                      value={category}
                      onChange={(event) => setCategory(event.target.value)}
                    />
                  </label>
                ) : null}
                {showField('criticality') ? (
                  <label className='space-y-1 text-sm'>
                    <span>{t('production.criticality')}</span>
                    <select
                      className={nativeSelectClass}
                      value={criticality}
                      onChange={(event) =>
                        setCriticality(
                          event.target.value as EquipmentCriticality,
                        )
                      }
                    >
                      <option value='high'>
                        {t('production.criticalityHigh')}
                      </option>
                      <option value='normal'>
                        {t('production.criticalityNormal')}
                      </option>
                      <option value='low'>
                        {t('production.criticalityLow')}
                      </option>
                    </select>
                  </label>
                ) : null}
              </div>
              <Button
                size='sm'
                disabled={
                  !selectedUnit ||
                  !access.canManage ||
                  createEquipment.isPending
                }
                onClick={() => {
                  if (!code.trim() || !name.trim()) {
                    toaster.show({
                      type: 'warning',
                      title: t('production.equipmentRequiredError'),
                    });
                    return;
                  }
                  createEquipment.mutate();
                }}
              >
                <Plus className='mr-1 size-4' />
                {t('production.addEquipment')}
              </Button>
              <div className='overflow-hidden rounded-lg border'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('production.equipmentCode')}</TableHead>
                      {showField('name') ? (
                        <TableHead>{t('production.equipmentName')}</TableHead>
                      ) : null}
                      {showField('criticality') ? (
                        <TableHead>{t('production.criticality')}</TableHead>
                      ) : null}
                      {showField('status') ? (
                        <TableHead>{t('production.equipmentStatus')}</TableHead>
                      ) : null}
                      {canViewAssets ? (
                        <TableHead>{t('production.assetColumn')}</TableHead>
                      ) : null}
                      {access.canManage ? (
                        <TableHead className='text-right'>
                          {t('production.actions')}
                        </TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {equipmentRows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className='font-mono text-xs'>
                          {row.code}
                        </TableCell>
                        {showField('name') ? (
                          <TableCell>
                            <div className='font-medium'>{row.name}</div>
                            {row.category || row.location ? (
                              <div className='text-xs text-muted-foreground'>
                                {[row.category, row.location]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            ) : null}
                          </TableCell>
                        ) : null}
                        {showField('criticality') ? (
                          <TableCell>
                            <StatusBadge
                              tone={criticalityTone(row.criticality)}
                              size='sm'
                            >
                              {t(`production.criticality_${row.criticality}`)}
                            </StatusBadge>
                          </TableCell>
                        ) : null}
                        {showField('status') ? (
                          <TableCell>
                            <StatusBadge
                              tone={equipmentStatusTone(row.status)}
                              size='sm'
                            >
                              {t(`production.equipmentStatus_${row.status}`)}
                            </StatusBadge>
                          </TableCell>
                        ) : null}
                        {canViewAssets ? (
                          <TableCell className='text-xs'>
                            {row.assetId ? (
                              <Link
                                to={`/functions/assets?subjectId=${row.subjectId}`}
                                className='text-primary hover:underline'
                              >
                                {row.assetCode
                                  ? `${row.assetCode} ${row.assetName ?? ''}`.trim()
                                  : t('production.linkedAsset')}
                              </Link>
                            ) : (
                              <span className='text-muted-foreground'>—</span>
                            )}
                          </TableCell>
                        ) : null}
                        {access.canManage ? (
                          <TableCell className='text-right'>
                            <div className='inline-flex items-center gap-1'>
                              <Button
                                size='sm'
                                variant='outline'
                                onClick={() => {
                                  setEquipmentId(row.id);
                                  setOrderType('repair');
                                  setActiveTab('orders');
                                }}
                              >
                                <Wrench className='mr-1 size-3.5' />
                                {t('production.reportOrder')}
                              </Button>
                              <Button
                                size='sm'
                                variant='ghost'
                                onClick={() => openEditEquipment(row)}
                              >
                                <Pencil className='mr-1 size-3.5' />
                                {t('production.editEquipment')}
                              </Button>
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                    {equipmentRows.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={equipmentColumnCount}
                          className='py-8 text-center text-muted-foreground'
                        >
                          {t('production.equipmentEmpty')}
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </TableBody>
                </Table>
              </div>
            </div>
          </Card>
        </TabsContent>

        <TabsContent value='orders'>
          <Card>
            <CardHeader>
              <CardTitle className='flex items-center gap-2'>
                <Wrench className='size-4' />
                {t('production.maintenanceList')}
              </CardTitle>
              <CardDescription>
                {t('production.maintenanceListHint')}
              </CardDescription>
            </CardHeader>
            <div className='space-y-4 px-6 pb-6'>
              <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
                <label className='space-y-1 text-sm'>
                  <span>{t('production.equipmentName')} *</span>
                  <select
                    className={nativeSelectClass}
                    value={effectiveEquipmentId}
                    onChange={(event) => setEquipmentId(event.target.value)}
                  >
                    {equipmentRows.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.code} {row.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className='space-y-1 text-sm'>
                  <span>{t('production.maintenanceType')}</span>
                  <select
                    className={nativeSelectClass}
                    value={orderType}
                    onChange={(event) =>
                      setOrderType(event.target.value as typeof orderType)
                    }
                  >
                    <option value='repair'>
                      {t('production.maintenanceType_repair')}
                    </option>
                    <option value='preventive'>
                      {t('production.maintenanceType_preventive')}
                    </option>
                    <option value='inspection'>
                      {t('production.maintenanceType_inspection')}
                    </option>
                  </select>
                </label>
                <label className='space-y-1 text-sm'>
                  <span>{t('production.priority')}</span>
                  <select
                    className={nativeSelectClass}
                    value={priority}
                    onChange={(event) =>
                      setPriority(event.target.value as typeof priority)
                    }
                  >
                    <option value='high'>{t('production.priorityHigh')}</option>
                    <option value='normal'>
                      {t('production.priorityNormal')}
                    </option>
                    <option value='low'>{t('production.priorityLow')}</option>
                  </select>
                </label>
                <label className='space-y-1 text-sm'>
                  <span>{t('production.assignee')}</span>
                  <Input
                    value={effectiveAssigneeName}
                    onChange={(event) => {
                      setAssigneeTouched(true);
                      setAssigneeName(event.target.value);
                    }}
                  />
                </label>
                <label className='space-y-1 text-sm sm:col-span-2 lg:col-span-4'>
                  <span>{t('production.faultDescription')} *</span>
                  <Input
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </label>
              </div>
              <Button
                size='sm'
                disabled={!access.canManage || createOrder.isPending}
                onClick={() => {
                  if (!effectiveEquipmentId || !description.trim()) {
                    toaster.show({
                      type: 'warning',
                      title: t('production.orderRequiredError'),
                    });
                    return;
                  }
                  createOrder.mutate();
                }}
              >
                <Plus className='mr-1 size-4' />
                {t('production.reportOrder')}
              </Button>
              <div className='space-y-3'>
                {orderRows.map((order) => (
                  <div key={order.id} className='rounded-md border p-3 text-sm'>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='font-mono text-xs'>
                          {order.orderNo}
                        </span>
                        <span className='font-medium'>
                          {order.equipmentName}
                        </span>
                        <StatusBadge tone='neutral' size='sm'>
                          {t(`production.maintenanceType_${order.type}`)}
                        </StatusBadge>
                        {order.assigneeName ? (
                          <span className='text-xs text-muted-foreground'>
                            {order.assigneeName}
                          </span>
                        ) : null}
                      </div>
                      <StatusBadge
                        tone={orderStatusTone(order.status)}
                        size='sm'
                      >
                        {t(`production.maintenanceStatus_${order.status}`)}
                      </StatusBadge>
                    </div>
                    <p className='mt-1.5 text-muted-foreground'>
                      {order.description}
                    </p>
                    {order.cause ? (
                      <p className='mt-1 text-xs text-muted-foreground'>
                        {t('production.cause')}: {order.cause}
                      </p>
                    ) : null}
                    {order.solution ? (
                      <p className='mt-1 text-xs text-muted-foreground'>
                        {t('production.solution')}: {order.solution}
                        {order.downtimeMinutes > 0
                          ? ` · ${order.downtimeMinutes} ${t('production.minuteUnit')}`
                          : ''}
                      </p>
                    ) : null}
                    {order.status === 'reported' ||
                    order.status === 'in_progress' ? (
                      <div className='mt-2 flex flex-wrap items-center gap-2'>
                        {order.status === 'reported' ? (
                          <Button
                            size='sm'
                            variant='outline'
                            disabled={!access.canManage || updateOrder.isPending}
                            onClick={() =>
                              updateOrder.mutate({
                                order,
                                status: 'in_progress',
                              })
                            }
                          >
                            {t('production.startRepair')}
                          </Button>
                        ) : null}
                        {order.status === 'in_progress' ? (
                          <Button
                            size='sm'
                            disabled={!access.canManage || updateOrder.isPending}
                            onClick={() => openCompleteOrder(order)}
                          >
                            {t('production.completeRepair')}
                          </Button>
                        ) : null}
                        <Button
                          size='sm'
                          variant='ghost'
                          disabled={!access.canManage || updateOrder.isPending}
                          onClick={() =>
                            updateOrder.mutate({ order, status: 'cancelled' })
                          }
                        >
                          {t('production.cancelOrder')}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ))}
                {orderRows.length === 0 ? (
                  <Empty className='min-h-32 border border-dashed'>
                    <EmptyHeader>
                      <EmptyMedia variant='icon'>
                        <Wrench />
                      </EmptyMedia>
                      <EmptyDescription>
                        {t('production.maintenanceEmpty')}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : null}
              </div>
            </div>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog
        open={Boolean(editingEquipment)}
        onOpenChange={(open) => !open && setEditingEquipment(null)}
      >
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('production.editEquipmentTitle')}</DialogTitle>
            <DialogDescription>
              {editingEquipment?.code} · {editingEquipment?.name}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3 sm:grid-cols-2'>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span>{t('production.equipmentName')} *</span>
              <Input
                value={editForm.name}
                onChange={(event) =>
                  setEditForm((cur) => ({ ...cur, name: event.target.value }))
                }
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.category')}</span>
              <Input
                value={editForm.category}
                onChange={(event) =>
                  setEditForm((cur) => ({
                    ...cur,
                    category: event.target.value,
                  }))
                }
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.equipmentLocation')}</span>
              <Input
                value={editForm.location}
                onChange={(event) =>
                  setEditForm((cur) => ({
                    ...cur,
                    location: event.target.value,
                  }))
                }
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.criticality')}</span>
              <select
                className={nativeSelectClass}
                value={editForm.criticality}
                onChange={(event) =>
                  setEditForm((cur) => ({
                    ...cur,
                    criticality: event.target.value as EquipmentCriticality,
                  }))
                }
              >
                <option value='high'>{t('production.criticalityHigh')}</option>
                <option value='normal'>
                  {t('production.criticalityNormal')}
                </option>
                <option value='low'>{t('production.criticalityLow')}</option>
              </select>
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.equipmentStatus')}</span>
              <select
                className={nativeSelectClass}
                value={editForm.status}
                onChange={(event) =>
                  setEditForm((cur) => ({
                    ...cur,
                    status: event.target.value as EquipmentStatus,
                  }))
                }
              >
                <option value='active'>
                  {t('production.equipmentStatus_active')}
                </option>
                <option value='maintenance'>
                  {t('production.equipmentStatus_maintenance')}
                </option>
                <option value='retired'>
                  {t('production.equipmentStatus_retired')}
                </option>
              </select>
            </label>
            {canViewAssets && assetOptions.length > 0 ? (
              <label className='grid gap-1 text-sm sm:col-span-2'>
                <span>{t('production.assetLinkOptional')}</span>
                <select
                  className={nativeSelectClass}
                  value={editForm.assetId}
                  onChange={(event) =>
                    setEditForm((cur) => ({
                      ...cur,
                      assetId: event.target.value,
                    }))
                  }
                >
                  <option value=''>{t('production.noAssetLink')}</option>
                  {assetOptions.map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      {asset.code} · {asset.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span>{t('production.equipmentNotes')}</span>
              <Textarea
                rows={2}
                value={editForm.notes}
                onChange={(event) =>
                  setEditForm((cur) => ({ ...cur, notes: event.target.value }))
                }
              />
            </label>
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setEditingEquipment(null)}
            >
              {t('production.cancel')}
            </Button>
            <Button
              disabled={
                !editingEquipment ||
                !editForm.name.trim() ||
                updateEquipment.isPending
              }
              onClick={() => {
                if (editingEquipment) updateEquipment.mutate(editingEquipment);
              }}
            >
              {updateEquipment.isPending
                ? t('production.saving')
                : t('production.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(completingOrder)}
        onOpenChange={(open) => !open && setCompletingOrder(null)}
      >
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('production.completeRepairTitle')}</DialogTitle>
            <DialogDescription>
              {completingOrder
                ? `${completingOrder.orderNo} · ${completingOrder.equipmentName} — ${t('production.completeRepairHint')}`
                : t('production.completeRepairHint')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.cause')}</span>
              <Input
                value={completeCause}
                placeholder={t('production.causePlaceholder')}
                onChange={(event) => setCompleteCause(event.target.value)}
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span>{t('production.solution')} *</span>
              <Textarea
                rows={3}
                value={completeSolution}
                placeholder={t('production.solutionPlaceholder')}
                onChange={(event) => setCompleteSolution(event.target.value)}
              />
            </label>
            <label className='grid gap-1 text-sm sm:w-48'>
              <span>{t('production.orderDowntimeMinutes')}</span>
              <Input
                type='number'
                min='0'
                max='100000'
                value={completeDowntimeMinutes}
                onChange={(event) =>
                  setCompleteDowntimeMinutes(event.target.value)
                }
              />
            </label>
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setCompletingOrder(null)}
            >
              {t('production.cancel')}
            </Button>
            <Button
              disabled={
                !completingOrder ||
                !completeSolution.trim() ||
                updateOrder.isPending
              }
              onClick={() => {
                if (!completingOrder) return;
                const mins = Math.max(
                  0,
                  Math.round(Number(completeDowntimeMinutes || 0)),
                );
                updateOrder.mutate({
                  order: completingOrder,
                  status: 'completed',
                  cause: completeCause.trim() || null,
                  solution: completeSolution.trim(),
                  downtimeMinutes: Number.isFinite(mins) ? mins : 0,
                });
              }}
            >
              {t('production.confirmComplete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
