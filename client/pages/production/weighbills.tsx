import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Download,
  PackagePlus,
  Plus,
  Printer,
  RefreshCw,
  Scale,
  Upload,
} from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import { Card, CardContent } from '#components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { nativeSelectClass } from '#components/native-controls';
import { Spinner } from '#components/ui/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { businessDate } from '#lib/business-date';
import {
  buildExcelCsv,
  downloadCsvFile,
  escapeHtml,
  parseCsvRecords,
  printHtmlVoucher,
} from '#lib/data-exchange';

type Weighbill = {
  id: string;
  subjectId: string;
  weighbillNo: string;
  businessDate: string;
  plateNo: string;
  sourceName: string;
  grossTons: string;
  tareTons: string;
  netTons: string;
  moisturePct: string;
  dryTons: string;
  settlementMode: 'disposal_fee' | 'purchase_cost';
  unitPrice: string;
  amount: string;
  stockDocumentId: string | null;
  status: string;
  sourceChannel?: string;
  deviceId?: string | null;
  voidReason?: string | null;
  notes: string | null;
};

type WeighbillListResult = {
  data: {
    items: Weighbill[];
    summary: {
      count: number;
      netTons: number;
      dryTons: number;
      disposalFeeAmount: number;
      purchaseCostAmount: number;
    };
  };
  meta?: { total: number; page: number; pageSize: number };
};

type SlagOptions = {
  units: { id: string; subjectId: string; code: string; name: string }[];
  warehouses: { id: string; subjectId: string; code: string; name: string }[];
  skus: { id: string; code: string; name: string }[];
};

type ImportResult = {
  imported: number;
  failed: number;
  errors: { row: number; message: string }[];
};

type TranslateFn = ReturnType<typeof useTranslation>['t'];

function printWeighbillTicket(t: TranslateFn, locale: string, row: Weighbill) {
  const modeLabel =
    row.settlementMode === 'disposal_fee'
      ? t('production.weighbillUi.modeDisposalLong')
      : t('production.weighbillUi.modePurchaseLong');
  const voidBadge =
    row.status === 'void'
      ? `<span class="stamp-void">${escapeHtml(t('production.weighbillUi.statusVoid'))}</span>`
      : '';
  const notesText =
    [
      row.notes,
      row.voidReason
        ? t('production.weighbillUi.voidReasonLabel', {
            reason: row.voidReason,
          })
        : '',
    ]
      .filter(Boolean)
      .join('；') || '—';
  const html = `
    <div class="voucher-header">
      <h1 class="voucher-title">${escapeHtml(t('production.weighbillUi.ticketTitle'))}${voidBadge}</h1>
      <div class="voucher-sub">${escapeHtml(t('production.weighbillUi.ticketSubtitle'))}</div>
    </div>
    <div class="meta-row">
      <span><strong>${escapeHtml(t('production.weighbillUi.colNo'))}: </strong>${escapeHtml(row.weighbillNo)}</span>
      <span><strong>${escapeHtml(t('production.weighbillUi.fieldBusinessDate'))}: </strong>${escapeHtml(row.businessDate)}</span>
      <span><strong>${escapeHtml(t('production.weighbillUi.printedAt'))}: </strong>${escapeHtml(new Date().toLocaleString(locale))}</span>
    </div>
    <table>
      <tbody>
        <tr>
          <th>${escapeHtml(t('production.weighbillUi.colPlate'))}</th>
          <td>${escapeHtml(row.plateNo)}</td>
          <th>${escapeHtml(t('production.weighbillUi.colSourcePlant'))}</th>
          <td>${escapeHtml(row.sourceName)}</td>
        </tr>
        <tr>
          <th>${escapeHtml(t('production.weighbillUi.colGrossTons'))}</th>
          <td class="num">${escapeHtml(row.grossTons)}</td>
          <th>${escapeHtml(t('production.weighbillUi.colTareTons'))}</th>
          <td class="num">${escapeHtml(row.tareTons)}</td>
        </tr>
        <tr>
          <th>${escapeHtml(t('production.weighbillUi.colNetTons'))}</th>
          <td class="num"><strong>${escapeHtml(row.netTons)}</strong></td>
          <th>${escapeHtml(t('production.weighbillUi.colMoisture'))}</th>
          <td class="num">${escapeHtml(row.moisturePct)}%</td>
        </tr>
        <tr>
          <th>${escapeHtml(t('production.weighbillUi.colDryTons'))}</th>
          <td class="num"><strong>${escapeHtml(row.dryTons)}</strong></td>
          <th>${escapeHtml(t('production.weighbillUi.colMode'))}</th>
          <td>${escapeHtml(modeLabel)}</td>
        </tr>
        <tr>
          <th>${escapeHtml(t('production.weighbillUi.colUnitPrice'))}</th>
          <td class="num">¥${escapeHtml(row.unitPrice)}</td>
          <th>${escapeHtml(t('production.weighbillUi.colAmount'))}</th>
          <td class="num"><strong>¥${escapeHtml(row.amount)}</strong></td>
        </tr>
        <tr>
          <th>${escapeHtml(t('production.weighbillUi.ticketNotesCol'))}</th>
          <td colspan="3">${escapeHtml(notesText)}</td>
        </tr>
      </tbody>
    </table>
    <div class="sign-grid">
      <div class="sign-item">${escapeHtml(t('production.weighbillUi.signWeigher'))}</div>
      <div class="sign-item">${escapeHtml(t('production.weighbillUi.signDriver'))}</div>
      <div class="sign-item">${escapeHtml(t('production.weighbillUi.signKeeper'))}</div>
      <div class="sign-item">${escapeHtml(t('production.weighbillUi.signFinance'))}</div>
    </div>
  `;
  printHtmlVoucher(
    `${t('production.weighbillUi.ticketFilePrefix')}-${row.weighbillNo}`,
    html,
  );
}

export default function ProductionWeighbillsPage() {
  const { t, i18n } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const urlSubjectId = params.get('subjectId') ?? '';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchText, setSearchText] = useState('');

  const { can: canManageProd } = useCan({
    resource: { type: 'settings', id: 'production' },
    action: 'manage',
  });
  const { can: canReportWeighbill } = useCan({
    resource: { type: 'settings', id: 'production' },
    action: 'report',
  });
  const { can: canManageFinance } = useCan({
    resource: { type: 'settings', id: 'finance' },
    action: 'manage',
  });
  const { can: canWarehouseCreate } = useCan({
    resource: { type: 'composite', id: 'warehouse.documents' },
    action: 'create',
  });
  const { can: canViewInbounds } = useCan({
    resource: { type: 'page', id: 'warehouse-inbounds' },
    action: 'access',
  });
  const canCreateWeighbill = canManageProd || canReportWeighbill;
  const canVoidWeighbill = canManageProd || canManageFinance;
  const canCreateInbound = canCreateWeighbill || canWarehouseCreate;

  const setup = useQuery({
    retry: false,
    queryKey: ['slag-weighbill-options', urlSubjectId],
    queryFn: ({ signal }) =>
      api.request<{ data: SlagOptions }>({
        path: 'slag/options',
        query: urlSubjectId ? { subjectId: urlSubjectId } : {},
        signal,
      }),
  });

  const units = setup.data?.data.units ?? [];
  const warehouses = setup.data?.data.warehouses ?? [];
  const skus = setup.data?.data.skus ?? [];
  const subjectId = urlSubjectId || units[0]?.subjectId || '';
  const companyWarehouses = warehouses.filter(
    (w) => !subjectId || w.subjectId === subjectId,
  );
  const slagSkuDefault =
    skus.find((s) => s.code.toUpperCase().includes('SLAG'))?.id ??
    skus[0]?.id ??
    '';

  const list = useQuery({
    retry: false,
    queryKey: ['slag-weighbills', subjectId, dateFrom, dateTo, searchText],
    queryFn: ({ signal }) =>
      api.request<WeighbillListResult>({
        path: 'slag/weighbills',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
          ...(searchText.trim() ? { q: searchText.trim() } : {}),
        },
        signal,
      }),
  });

  const [open, setOpen] = useState(false);
  const [voidRow, setVoidRow] = useState<Weighbill | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const [form, setForm] = useState<{
    businessDate: string;
    plateNo: string;
    sourceName: string;
    grossTons: string;
    tareTons: string;
    moisturePct: string;
    settlementMode: 'disposal_fee' | 'purchase_cost';
    unitPrice: string;
    warehouseId: string;
    skuId: string;
    autoSettlement: boolean;
    notes: string;
  }>(() => ({
    businessDate: businessDate(),
    plateNo: '',
    sourceName: '',
    grossTons: '',
    tareTons: '',
    moisturePct: '18',
    settlementMode: 'disposal_fee',
    unitPrice: '45',
    warehouseId: '',
    skuId: '',
    autoSettlement: true,
    notes: '',
  }));

  const gross = Number(form.grossTons) || 0;
  const tare = Number(form.tareTons) || 0;
  const moisture = Number(form.moisturePct) || 0;
  const price = Number(form.unitPrice) || 0;
  const previewNet = Math.max(0, Math.round((gross - tare) * 1000) / 1000);
  const previewDry =
    Math.round(previewNet * (1 - moisture / 100) * 1000) / 1000;
  const previewAmt = Math.round(previewNet * price * 100) / 100;

  const create = useMutation({
    mutationFn: () =>
      api.request<{ data: Weighbill }>({
        path: 'slag/weighbills',
        method: 'POST',
        json: {
          subjectId,
          unitId: units.find((u) => u.subjectId === subjectId)?.id ?? null,
          businessDate: form.businessDate,
          plateNo: form.plateNo.trim(),
          sourceName: form.sourceName.trim(),
          skuId: form.skuId || slagSkuDefault || null,
          warehouseId: form.warehouseId || companyWarehouses[0]?.id || null,
          grossTons: gross,
          tareTons: tare,
          moisturePct: moisture,
          settlementMode: form.settlementMode,
          unitPrice: price,
          autoSettlement: form.autoSettlement,
          notes: form.notes.trim() || null,
        },
      }),
    onSuccess: (res) => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      toaster.show({
        type: 'success',
        title: t('production.weighbillUi.createdToast', {
          no: res.data.weighbillNo,
        }),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('production.weighbillUi.createFailedToast'),
      });
    },
  });

  const inbound = useMutation({
    mutationFn: (id: string) =>
      api.request<{ data: Weighbill }>({
        path: `slag/weighbills/${id}/inbound`,
        method: 'POST',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      toaster.show({
        type: 'success',
        title: t('production.weighbillUi.inboundCreatedToast'),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('production.weighbillUi.inboundFailedToast'),
      });
    },
  });

  const voidMutation = useMutation({
    mutationFn: () => {
      if (!voidRow)
        throw new Error(t('production.weighbillUi.noRowSelected'));
      return api.request<{ data: Weighbill }>({
        path: `slag/weighbills/${voidRow.id}/void`,
        method: 'POST',
        json: { reason: voidReason.trim() },
      });
    },
    onSuccess: () => {
      setVoidRow(null);
      setVoidReason('');
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      toaster.show({
        type: 'success',
        title: t('production.weighbillUi.voidedToast'),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('production.weighbillUi.voidFailedToast'),
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: () => {
      const records = parseCsvRecords(importCsvText);
      if (records.length < 2) {
        throw new Error(t('production.weighbillUi.csvMinRowsError'));
      }
      const rows = records.slice(1).map((cols) => ({
        businessDate: cols[0] ?? '',
        plateNo: cols[1] ?? '',
        sourceName: cols[2] ?? '',
        grossTons: Number(cols[3] ?? 0),
        tareTons: Number(cols[4] ?? 0),
        moisturePct: Number(cols[5] ?? 0),
        settlementMode:
          cols[6] === 'purchase_cost' || cols[6] === '原渣采购'
            ? ('purchase_cost' as const)
            : ('disposal_fee' as const),
        unitPrice: Number(cols[7] ?? 0),
        autoSettlement: cols[8] !== 'false' && cols[8] !== '否',
        notes: cols[9] || null,
      }));
      return api.request<{ data: ImportResult }>({
        path: 'slag/weighbills/import',
        method: 'POST',
        json: {
          subjectId,
          warehouseId: companyWarehouses[0]?.id ?? null,
          skuId: slagSkuDefault || null,
          rows,
        },
      });
    },
    onSuccess: (res) => {
      setImportResult(res.data);
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      toaster.show({
        type: res.data.failed > 0 ? 'warning' : 'success',
        title: t('production.weighbillUi.importDoneToast', {
          imported: res.data.imported,
          failed: res.data.failed,
        }),
      });
    },
    onError: (err) => {
      toaster.show({
        type: 'error',
        title:
          err instanceof Error
            ? err.message
            : t('production.weighbillUi.importFailedToast'),
      });
    },
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (
      !subjectId ||
      !form.plateNo.trim() ||
      !form.sourceName.trim() ||
      gross <= 0 ||
      tare < 0 ||
      gross <= tare
    ) {
      toaster.show({
        type: 'error',
        title: t('production.weighbillUi.validationWeightsError'),
      });
      return;
    }
    if (moisture < 0 || moisture > 80 || price < 0) {
      toaster.show({
        type: 'error',
        title: t('production.weighbillUi.validationMoistureError'),
      });
      return;
    }
    create.mutate();
  };

  const handleVoidSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (voidReason.trim().length < 2) {
      toaster.show({
        type: 'warning',
        title: t('production.weighbillUi.voidReasonWarn'),
      });
      return;
    }
    voidMutation.mutate();
  };

  const handleCsvUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportCsvText(typeof reader.result === 'string' ? reader.result : '');
      setImportResult(null);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const items = list.data?.data.items ?? [];
  const summary = list.data?.data.summary ?? {
    count: 0,
    netTons: 0,
    dryTons: 0,
    disposalFeeAmount: 0,
    purchaseCostAmount: 0,
  };
  const hasFilters = Boolean(dateFrom || dateTo || searchText.trim());
  const companySuffix = subjectId
    ? `?subjectId=${encodeURIComponent(subjectId)}`
    : '';

  const handleExportCsv = () => {
    const csv = buildExcelCsv(items, [
      { key: 'weighbillNo', label: t('production.weighbillUi.colNo') },
      {
        key: 'businessDate',
        label: t('production.weighbillUi.fieldBusinessDate'),
      },
      { key: 'plateNo', label: t('production.weighbillUi.colPlate') },
      { key: 'sourceName', label: t('production.weighbillUi.colSourcePlant') },
      { key: 'grossTons', label: t('production.weighbillUi.colGrossTons') },
      { key: 'tareTons', label: t('production.weighbillUi.colTareTons') },
      { key: 'netTons', label: t('production.weighbillUi.colNetTons') },
      { key: 'moisturePct', label: t('production.weighbillUi.colMoisture') },
      { key: 'dryTons', label: t('production.weighbillUi.colDryTons') },
      {
        key: 'settlementMode',
        label: t('production.weighbillUi.colMode'),
        value: (r) =>
          r.settlementMode === 'disposal_fee'
            ? t('production.weighbillUi.modeDisposal')
            : t('production.weighbillUi.modePurchase'),
      },
      { key: 'unitPrice', label: t('production.weighbillUi.colUnitPrice') },
      { key: 'amount', label: t('production.weighbillUi.colAmount') },
      {
        key: 'status',
        label: t('production.weighbillUi.colStatus'),
        value: (r) =>
          r.status === 'void'
            ? t('production.weighbillUi.statusVoid')
            : t('production.weighbillUi.statusActive'),
      },
      { key: 'notes', label: t('production.weighbillUi.colNotes') },
    ]);
    downloadCsvFile(
      `${t('production.weighbillUi.exportFilePrefix')}-${businessDate()}.csv`,
      csv,
    );
  };

  const handleDownloadTemplate = () => {
    const template = buildExcelCsv(
      [
        {
          businessDate: businessDate(),
          plateNo: '沪A·88612',
          sourceName: t('production.weighbillUi.templateSourcePlant'),
          grossTons: '42.500',
          tareTons: '12.500',
          moisturePct: '18',
          settlementMode: 'disposal_fee',
          unitPrice: '45.00',
          autoSettlement: 'true',
          notes: t('production.weighbillUi.templateNote'),
        },
      ],
      [
        {
          key: 'businessDate',
          label: `${t('production.weighbillUi.fieldBusinessDate')}(YYYY-MM-DD)`,
        },
        { key: 'plateNo', label: t('production.weighbillUi.colPlate') },
        {
          key: 'sourceName',
          label: t('production.weighbillUi.colSourcePlant'),
        },
        { key: 'grossTons', label: t('production.weighbillUi.colGrossTons') },
        { key: 'tareTons', label: t('production.weighbillUi.colTareTons') },
        { key: 'moisturePct', label: t('production.weighbillUi.colMoisture') },
        {
          key: 'settlementMode',
          label: `${t('production.weighbillUi.colMode')}(disposal_fee/purchase_cost)`,
        },
        { key: 'unitPrice', label: t('production.weighbillUi.colUnitPrice') },
        {
          key: 'autoSettlement',
          label: t('production.weighbillUi.templateAutoSettlement'),
        },
        { key: 'notes', label: t('production.weighbillUi.colNotes') },
      ],
    );
    downloadCsvFile(
      `${t('production.weighbillUi.templateFilename')}.csv`,
      template,
    );
  };

  return (
    <PageContainer>
      <PageHeader
        title={t('production.weighbillUi.title')}
        description={t('production.weighbillUi.description')}
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              size='icon'
              aria-label={t('production.weighbillUi.refresh')}
              onClick={() => void list.refetch()}
            >
              <RefreshCw className='size-4' />
            </Button>
            <Button
              variant='outline'
              disabled={items.length === 0}
              onClick={handleExportCsv}
            >
              <Download className='size-4' />
              {t('production.weighbillUi.exportExcel')}
            </Button>
            {canCreateWeighbill ? (
              <Button
                variant='outline'
                disabled={!subjectId}
                onClick={() => {
                  setImportResult(null);
                  setImportOpen(true);
                }}
              >
                <Upload className='size-4' />
                {t('production.weighbillUi.bulkImport')}
              </Button>
            ) : null}
            {canCreateWeighbill ? (
              <Button
                disabled={!subjectId}
                onClick={() => {
                  setForm((old) => ({
                    ...old,
                    warehouseId:
                      old.warehouseId || companyWarehouses[0]?.id || '',
                    skuId: old.skuId || slagSkuDefault,
                  }));
                  setOpen(true);
                }}
              >
                <Plus className='size-4' />
                {t('production.weighbillUi.newBtn')}
              </Button>
            ) : null}
          </div>
        }
      />

      <ReadOnlyNotice
        canManage={canCreateWeighbill}
        canApprove={canCreateInbound}
      />

      <div className='flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3'>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>
            {t('production.weighbillUi.dateFrom')}
          </span>
          <Input
            type='date'
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className='h-8 w-36'
          />
        </label>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>
            {t('production.weighbillUi.dateTo')}
          </span>
          <Input
            type='date'
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className='h-8 w-36'
          />
        </label>
        <label className='grid gap-1 text-xs'>
          <span className='text-muted-foreground'>
            {t('production.weighbillUi.searchLabel')}
          </span>
          <Input
            placeholder={t('production.weighbillUi.searchPlaceholder')}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            className='h-8 w-52'
          />
        </label>
        {hasFilters ? (
          <Button
            size='sm'
            variant='ghost'
            onClick={() => {
              setDateFrom('');
              setDateTo('');
              setSearchText('');
            }}
          >
            {t('production.weighbillUi.resetFilters')}
          </Button>
        ) : null}
      </div>

      <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
        <Card>
          <CardContent className='py-4'>
            <div className='text-xs text-muted-foreground'>
              {t('production.weighbillUi.kpiTrips')}
            </div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              {summary.count} {t('production.weighbillUi.tripUnit')}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-4'>
            <div className='text-xs text-muted-foreground'>
              {t('production.weighbillUi.kpiNetTons')}
            </div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              {summary.netTons.toLocaleString()}{' '}
              {t('production.weighbillUi.tonUnit')}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-4'>
            <div className='text-xs text-muted-foreground'>
              {t('production.weighbillUi.kpiDryTons')}
            </div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              {summary.dryTons.toLocaleString()}{' '}
              {t('production.weighbillUi.tonUnit')}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-4'>
            <div className='text-xs text-muted-foreground'>
              {t('production.weighbillUi.kpiSettlement')}
            </div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              ¥{summary.disposalFeeAmount.toLocaleString()}
              {summary.purchaseCostAmount > 0 ? (
                <span className='ml-2 text-sm font-normal text-muted-foreground'>
                  / {t('production.weighbillUi.purchaseShortPrefix')} ¥
                  {summary.purchaseCostAmount.toLocaleString()}
                </span>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>

      {list.error ? (
        <Alert variant='destructive'>
          <AlertDescription className='flex items-center justify-between gap-3'>
            <span>
              {list.error instanceof Error
                ? list.error.message
                : t('production.weighbillUi.loadFailed')}
            </span>
            <Button
              size='sm'
              variant='outline'
              onClick={() => void list.refetch()}
            >
              {t('production.weighbillUi.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : list.isLoading ? (
        <div className='flex min-h-48 items-center justify-center rounded-lg border bg-card'>
          <Spinner />
        </div>
      ) : (
        <div className='overflow-x-auto rounded-lg border bg-card'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colNo')}
                </TableHead>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colDate')}
                </TableHead>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colPlate')}
                </TableHead>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colSourcePlant')}
                </TableHead>
                <TableHead className='whitespace-nowrap text-right'>
                  {t('production.weighbillUi.colNetTons')}
                </TableHead>
                <TableHead className='whitespace-nowrap text-right'>
                  {t('production.weighbillUi.colMoisture')}
                </TableHead>
                <TableHead className='whitespace-nowrap text-right'>
                  {t('production.weighbillUi.colDryTons')}
                </TableHead>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colMode')}
                </TableHead>
                <TableHead className='whitespace-nowrap text-right'>
                  {t('production.weighbillUi.colAmount')}
                </TableHead>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colChannel')}
                </TableHead>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colStatus')}
                </TableHead>
                <TableHead className='sticky right-0 whitespace-nowrap bg-card text-right'>
                  {t('production.weighbillUi.colActions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={12}
                    className='py-10 text-center text-sm text-muted-foreground'
                  >
                    <Scale className='mx-auto mb-2 size-6 opacity-50' />
                    {hasFilters
                      ? t('production.weighbillUi.noResults')
                      : canCreateWeighbill
                        ? t('production.weighbillUi.emptyManage')
                        : t('production.weighbillUi.emptyReadOnly')}
                  </TableCell>
                </TableRow>
              ) : (
                items.map((row) => {
                  const isVoid = row.status === 'void';
                  return (
                    <TableRow
                      key={row.id}
                      className={isVoid ? 'opacity-60' : undefined}
                    >
                      <TableCell className='whitespace-nowrap font-mono text-xs'>
                        {row.weighbillNo}
                      </TableCell>
                      <TableCell className='whitespace-nowrap'>
                        {row.businessDate}
                      </TableCell>
                      <TableCell className='whitespace-nowrap font-medium'>
                        {row.plateNo}
                      </TableCell>
                      <TableCell
                        className='max-w-[160px] truncate'
                        title={row.sourceName}
                      >
                        {row.sourceName}
                      </TableCell>
                      <TableCell className='whitespace-nowrap text-right tabular-nums'>
                        {row.netTons}
                      </TableCell>
                      <TableCell className='whitespace-nowrap text-right tabular-nums'>
                        {row.moisturePct}%
                      </TableCell>
                      <TableCell className='whitespace-nowrap text-right tabular-nums'>
                        {row.dryTons}
                      </TableCell>
                      <TableCell className='whitespace-nowrap'>
                        <StatusBadge
                          tone={
                            row.settlementMode === 'disposal_fee'
                              ? 'info'
                              : 'neutral'
                          }
                          size='sm'
                        >
                          {row.settlementMode === 'disposal_fee'
                            ? t('production.weighbillUi.modeDisposal')
                            : t('production.weighbillUi.modePurchase')}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className='whitespace-nowrap text-right tabular-nums'>
                        ¥{Number(row.amount).toLocaleString()}
                      </TableCell>
                      <TableCell className='whitespace-nowrap'>
                        <StatusBadge
                          tone={
                            row.sourceChannel === 'device' ? 'info' : 'neutral'
                          }
                          size='sm'
                          title={
                            row.deviceId
                              ? t('production.weighbillUi.deviceTooltip', {
                                  id: row.deviceId,
                                })
                              : undefined
                          }
                        >
                          {row.sourceChannel === 'device'
                            ? t('production.weighbillUi.channelDevice')
                            : row.sourceChannel === 'import'
                              ? t('production.weighbillUi.channelImport')
                              : t('production.weighbillUi.channelManual')}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className='whitespace-nowrap'>
                        <StatusBadge
                          tone={isVoid ? 'warning' : 'success'}
                          size='sm'
                        >
                          {isVoid
                            ? t('production.weighbillUi.statusVoid')
                            : t('production.weighbillUi.statusActive')}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className='sticky right-0 whitespace-nowrap bg-card text-right'>
                        <div className='inline-flex items-center gap-1.5'>
                          <Button
                            size='sm'
                            variant='ghost'
                            title={t('production.weighbillUi.printTooltip')}
                            onClick={() =>
                              printWeighbillTicket(t, i18n.language, row)
                            }
                          >
                            <Printer className='size-3.5' />
                            {t('production.weighbillUi.actionPrint')}
                          </Button>
                          {!isVoid ? (
                            row.stockDocumentId ? (
                              canViewInbounds ? (
                                <Link
                                  className='text-xs text-primary hover:underline'
                                  to={`/functions/warehouse/inbounds/${row.stockDocumentId}${companySuffix}`}
                                >
                                  {t('production.weighbillUi.viewInbound')}
                                </Link>
                              ) : (
                                <StatusBadge tone='info' size='sm'>
                                  {t(
                                    'production.weighbillUi.inboundDraftBadge',
                                  )}
                                </StatusBadge>
                              )
                            ) : canCreateInbound ? (
                              <Button
                                size='sm'
                                variant='outline'
                                disabled={inbound.isPending}
                                onClick={() => inbound.mutate(row.id)}
                              >
                                <PackagePlus className='size-3.5' />
                                {t('production.weighbillUi.actionInboundDraft')}
                              </Button>
                            ) : null
                          ) : null}
                          {!isVoid && canVoidWeighbill ? (
                            <Button
                              size='sm'
                              variant='ghost'
                              className='text-destructive hover:text-destructive'
                              onClick={() => {
                                setVoidRow(row);
                                setVoidReason('');
                              }}
                            >
                              <Ban className='size-3.5' />
                              {t('production.weighbillUi.actionVoid')}
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create weighbill dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>
              {t('production.weighbillUi.createDialogTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('production.weighbillUi.createDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className='grid gap-3 sm:grid-cols-2'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldBusinessDate')}
              </span>
              <Input
                type='date'
                value={form.businessDate}
                onChange={(e) =>
                  setForm({ ...form, businessDate: e.target.value })
                }
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldPlate')}
              </span>
              <Input
                placeholder={t('production.weighbillUi.platePlaceholder')}
                value={form.plateNo}
                onChange={(e) => setForm({ ...form, plateNo: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm sm:col-span-2'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldSourcePlant')}
              </span>
              <Input
                placeholder={t('production.weighbillUi.sourcePlantPlaceholder')}
                value={form.sourceName}
                onChange={(e) =>
                  setForm({ ...form, sourceName: e.target.value })
                }
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldGrossTons')}
              </span>
              <Input
                type='number'
                step='0.001'
                value={form.grossTons}
                onChange={(e) =>
                  setForm({ ...form, grossTons: e.target.value })
                }
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldTareTons')}
              </span>
              <Input
                type='number'
                step='0.001'
                value={form.tareTons}
                onChange={(e) => setForm({ ...form, tareTons: e.target.value })}
                required
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldMoisture')}
              </span>
              <Input
                type='number'
                step='0.1'
                value={form.moisturePct}
                onChange={(e) =>
                  setForm({ ...form, moisturePct: e.target.value })
                }
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.colMode')}
              </span>
              <select
                className={nativeSelectClass}
                value={form.settlementMode}
                onChange={(e) =>
                  setForm({
                    ...form,
                    settlementMode: e.target.value as
                      | 'disposal_fee'
                      | 'purchase_cost',
                  })
                }
              >
                <option value='disposal_fee'>
                  {t('production.weighbillUi.modeDisposalLong')}
                </option>
                <option value='purchase_cost'>
                  {t('production.weighbillUi.modePurchaseLong')}
                </option>
              </select>
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.colUnitPrice')}
              </span>
              <Input
                type='number'
                step='0.01'
                value={form.unitPrice}
                onChange={(e) =>
                  setForm({ ...form, unitPrice: e.target.value })
                }
              />
            </label>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldWarehouse')}
              </span>
              <select
                className={nativeSelectClass}
                value={form.warehouseId}
                onChange={(e) =>
                  setForm({ ...form, warehouseId: e.target.value })
                }
              >
                <option value=''>
                  {t('production.weighbillUi.chooseWarehouse')}
                </option>
                {companyWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <div className='rounded-md bg-muted/40 px-3 py-2 text-xs sm:col-span-2'>
              {t('production.weighbillUi.livePreview', {
                net: previewNet,
                dry: previewDry,
                amount: previewAmt.toLocaleString(),
              })}
            </div>
            <label className='flex items-center gap-2 text-xs sm:col-span-2'>
              <input
                type='checkbox'
                checked={form.autoSettlement}
                onChange={(e) =>
                  setForm({ ...form, autoSettlement: e.target.checked })
                }
              />
              {t('production.weighbillUi.autoSettlementLabel')}
            </label>
            <DialogFooter className='sm:col-span-2'>
              <Button
                type='button'
                variant='outline'
                onClick={() => setOpen(false)}
              >
                {t('production.weighbillUi.cancel')}
              </Button>
              <Button type='submit' disabled={create.isPending}>
                {create.isPending
                  ? t('production.weighbillUi.saving')
                  : t('production.weighbillUi.saveBtn')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Void weighbill dialog */}
      <Dialog
        open={Boolean(voidRow)}
        onOpenChange={(o) => !o && setVoidRow(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {t('production.weighbillUi.voidDialogTitle', {
                no: voidRow?.weighbillNo ?? '',
              })}
            </DialogTitle>
            <DialogDescription>
              {t('production.weighbillUi.voidDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleVoidSubmit} className='grid gap-3'>
            <label className='grid gap-1 text-sm'>
              <span className='text-muted-foreground'>
                {t('production.weighbillUi.fieldVoidReason')}
              </span>
              <Input
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder={t('production.weighbillUi.voidReasonPlaceholder')}
                required
              />
            </label>
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setVoidRow(null)}
              >
                {t('production.weighbillUi.cancel')}
              </Button>
              <Button
                type='submit'
                variant='destructive'
                disabled={voidMutation.isPending}
              >
                {voidMutation.isPending
                  ? t('production.weighbillUi.processing')
                  : t('production.weighbillUi.confirmVoidBtn')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bulk CSV import dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className='sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle>
              {t('production.weighbillUi.importDialogTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('production.weighbillUi.importDialogDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className='grid gap-3'>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={handleDownloadTemplate}
              >
                <Download className='size-3.5' />
                {t('production.weighbillUi.downloadTemplate')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className='size-3.5' />
                {t('production.weighbillUi.chooseCsvFile')}
              </Button>
              <input
                ref={fileInputRef}
                type='file'
                accept='.csv,text/csv'
                className='hidden'
                onChange={handleCsvUpload}
              />
            </div>
            <textarea
              className='min-h-[160px] w-full rounded-md border bg-background p-2.5 font-mono text-xs'
              placeholder={t('production.weighbillUi.csvPastePlaceholder')}
              value={importCsvText}
              onChange={(e) => setImportCsvText(e.target.value)}
            />
            {importResult ? (
              <div className='rounded-md border bg-muted/30 p-3 text-xs'>
                <div>
                  {t('production.weighbillUi.importResultSummary', {
                    imported: importResult.imported,
                    failed: importResult.failed,
                  })}
                </div>
                {importResult.errors.length > 0 ? (
                  <ul className='mt-2 list-disc space-y-1 pl-4 text-destructive'>
                    {importResult.errors.slice(0, 10).map((err) => (
                      <li key={err.row}>
                        {t('production.weighbillUi.importRowError', {
                          row: err.row,
                          message: err.message,
                        })}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setImportOpen(false)}
              >
                {t('production.weighbillUi.close')}
              </Button>
              <Button
                type='button'
                disabled={importMutation.isPending || !importCsvText.trim()}
                onClick={() => importMutation.mutate()}
              >
                {importMutation.isPending
                  ? t('production.weighbillUi.importing')
                  : t('production.weighbillUi.startImport')}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
