import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  applyPlate,
  newTicket,
  nextTruck,
  ticketWeights,
  type PlateDefaults,
} from './weighbill-entry.js';
import { Link, useSearchParams } from 'react-router';
import { useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CloudUpload,
  Download,
  FileSpreadsheet,
  PackagePlus,
  Plus,
  Printer,
  RefreshCw,
  Scale,
  Upload,
  WifiOff,
} from 'lucide-react';
import {
  SlagSourcePricesDialog,
  type SlagSourcePriceRow,
} from './slag-source-prices-dialog.js';
import {
  enqueueOfflineItem,
  playErrorFeedback,
  playSuccessFeedback,
  readOfflineQueue,
  removeOfflineItem,
  type OfflineQueuedEntry,
} from '#lib/field-feedback';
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
  unitPrice: string | null;
  pricingState?: 'pending' | 'priced' | null;
  stockDocumentStatus?: string | null;
  stockDocumentUpdatedAt?: string | null;
  amount: string | null;
  warehouseId?: string | null;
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
    priceMasked?: boolean;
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

function printWeighbillTicket(
  t: TranslateFn,
  locale: string,
  row: Weighbill,
  priceMasked: boolean,
) {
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
        ${
          row.pricingState === 'pending'
            ? '<tr><td colspan="4">' +
              escapeHtml(t('handoff.pending')) +
              '</td></tr>'
            : priceMasked || row.unitPrice === null
              ? ''
              : `<tr>
          <th>${escapeHtml(t('production.weighbillUi.colUnitPrice'))}</th>
          <td class="num">¥${escapeHtml(row.unitPrice)}</td>
          <th>${escapeHtml(t('production.weighbillUi.colAmount'))}</th>
          <td class="num"><strong>¥${escapeHtml(row.amount ?? '0.00')}</strong></td>
        </tr>`
        }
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
  const [params, setParams] = useSearchParams();
  const pendingOnly = params.get('pricingState') === 'pending';
  const urlSubjectId = params.get('subjectId') ?? '';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [filters, setFilters] = useState({
    subjectKey: urlSubjectId,
    dateFrom: '',
    dateTo: '',
    searchText: '',
  });
  const dateFrom = filters.subjectKey === urlSubjectId ? filters.dateFrom : '';
  const dateTo = filters.subjectKey === urlSubjectId ? filters.dateTo : '';
  const searchText =
    filters.subjectKey === urlSubjectId ? filters.searchText : '';
  const setDateFrom = (value: string) =>
    setFilters((cur) => ({
      ...(cur.subjectKey === urlSubjectId
        ? cur
        : {
            subjectKey: urlSubjectId,
            dateFrom: '',
            dateTo: '',
            searchText: '',
          }),
      dateFrom: value,
    }));
  const setDateTo = (value: string) =>
    setFilters((cur) => ({
      ...(cur.subjectKey === urlSubjectId
        ? cur
        : {
            subjectKey: urlSubjectId,
            dateFrom: '',
            dateTo: '',
            searchText: '',
          }),
      dateTo: value,
    }));
  const setSearchText = (value: string) =>
    setFilters((cur) => ({
      ...(cur.subjectKey === urlSubjectId
        ? cur
        : {
            subjectKey: urlSubjectId,
            dateFrom: '',
            dateTo: '',
            searchText: '',
          }),
      searchText: value,
    }));

  const { can: canManageProd } = useCan({
    resource: { type: 'settings', id: 'production' },
    action: 'manage',
  });
  const { can: canReportWeighbill } = useCan({
    resource: { type: 'settings', id: 'production' },
    action: 'report',
  });
  const { can: canWarehouseCreate } = useCan({
    resource: { type: 'composite', id: 'warehouse.documents' },
    action: 'create',
  });
  const { can: canViewInbounds } = useCan({
    resource: { type: 'page', id: 'warehouse-inbounds' },
    action: 'access',
  });
  const { can: canViewFinance } = useCan({
    resource: { type: 'settings', id: 'finance' },
    action: 'read',
  });
  const { can: canManageFinance } = useCan({
    resource: { type: 'settings', id: 'finance' },
    action: 'manage',
  });
  const { can: canApproveFinance } = useCan({
    resource: { type: 'settings', id: 'finance' },
    action: 'approve',
  });
  const canCreateWeighbill = canManageProd || canReportWeighbill;
  const canVoidWeighbill = canManageProd;
  const canCreateInbound = canCreateWeighbill || canWarehouseCreate;
  const canManageContractPrices = canManageFinance || canApproveFinance;

  const setup = useQuery({
    retry: false,
    // Company-scoped history and inbound handoff do not need ticket defaults.
    enabled: !urlSubjectId || Boolean(canCreateWeighbill),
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
  // Prefer the raw slag yard over alphabetical first warehouse (which could be finished eco-sand yard!).
  const rawSlagWarehouseDefault =
    companyWarehouses.find((w) => {
      const text = `${w.code} ${w.name}`.toUpperCase();
      return (
        text.includes('RAW') ||
        text.includes('SLAG') ||
        w.name.includes('原渣') ||
        w.name.includes('原料')
      );
    })?.id ?? (companyWarehouses.length === 1 ? companyWarehouses[0].id : '');
  const slagSkuDefault =
    skus.find((s) => s.code.toUpperCase().includes('SLAG'))?.id ??
    (skus.length === 1 ? skus[0].id : '');

  const [page, setPage] = useState(1);
  const pageSize = 50;
  const [exporting, setExporting] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [offlineQueue, setOfflineQueue] = useState<
    OfflineQueuedEntry<Record<string, unknown>>[]
  >(() => readOfflineQueue<Record<string, unknown>>('weighbills'));
  const [syncingOffline, setSyncingOffline] = useState(false);

  const syncOfflineQueue = async () => {
    const queued = readOfflineQueue<Record<string, unknown>>('weighbills');
    if (queued.length === 0 || syncingOffline) return;
    setSyncingOffline(true);
    let synced = 0;
    try {
      for (const entry of queued) {
        try {
          await api.request({
            path: 'slag/weighbills',
            method: 'POST',
            json: entry.payload,
          });
          setOfflineQueue(removeOfflineItem('weighbills', entry.id));
          synced += 1;
        } catch {
          break;
        }
      }
      if (synced > 0) {
        playSuccessFeedback();
        void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
        void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
        toaster.show({
          type: 'success',
          title: t('enterprise.frontline.syncedOffline', { count: synced }),
        });
      }
    } finally {
      setSyncingOffline(false);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      setIsOnline(true);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const list = useQuery({
    retry: false,
    queryKey: [
      'slag-weighbills',
      subjectId,
      dateFrom,
      dateTo,
      searchText,
      page,
      pendingOnly,
    ],
    queryFn: ({ signal }) =>
      api.request<WeighbillListResult>({
        path: 'slag/weighbills',
        query: {
          ...(subjectId ? { subjectId } : {}),
          ...(pendingOnly ? { pricingState: 'pending' } : {}),
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
          ...(searchText.trim() ? { q: searchText.trim() } : {}),
          page,
          pageSize,
        },
        signal,
      }),
  });
  const totalWeighbills =
    list.data?.meta?.total ?? list.data?.data.items.length ?? 0;
  const totalWeighbillPages = Math.max(
    1,
    Math.ceil(totalWeighbills / pageSize),
  );

  const [open, setOpen] = useState(false);
  const [pricesOpen, setPricesOpen] = useState(false);
  const [keepOpenAfterSave, setKeepOpenAfterSave] = useState(false);
  const [formSubmitted, setFormSubmitted] = useState(false);
  const [touchedFields, setTouchedFields] = useState<Set<string>>(
    () => new Set(),
  );
  const [autoFillHint, setAutoFillHint] = useState<'' | 'plate' | 'source'>('');
  const [voidRow, setVoidRow] = useState<Weighbill | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const [form, setForm] = useState(() => newTicket(businessDate()));
  const editsRef = useRef(new Set<string>());
  const initialTicketRef = useRef(form);
  const lookupRef = useRef({ id: 0 });
  const plateLookupRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTicket = (ticket: typeof form) => {
    lookupRef.current.id++;
    if (plateLookupRef.current) clearTimeout(plateLookupRef.current);
    initialTicketRef.current = ticket;
    setForm(ticket);
    setFormSubmitted(false);
    editsRef.current.clear();
    setTouchedFields(new Set());
    setAutoFillHint('');
  };
  const { gross, tare, grossValid, tareValid, weightsValid } = ticketWeights(
    form.grossTons,
    form.tareTons,
  );
  const moisture = Number(form.moisturePct);
  const moistureValid =
    form.moisturePct.trim() === '' ||
    (Number.isFinite(moisture) && moisture >= 0 && moisture <= 80);
  const safeMoisture =
    moistureValid && Number.isFinite(moisture) ? moisture : 0;
  const sourcePricesQuery = useQuery({
    retry: false,
    enabled: Boolean(subjectId && canCreateWeighbill),
    staleTime: 60_000,
    queryKey: ['slag-source-prices', subjectId],
    queryFn: ({ signal }) =>
      api.request<{
        data: { items: SlagSourcePriceRow[]; priceMasked: boolean };
      }>({
        path: 'slag/source-prices',
        query: { subjectId },
        signal,
      }),
  });
  const contractPrices = useMemo(
    () => sourcePricesQuery.data?.data.items ?? [],
    [sourcePricesQuery.data?.data.items],
  );
  const priceMasked =
    list.data?.data.priceMasked ??
    sourcePricesQuery.data?.data.priceMasked ??
    !canViewFinance;
  const eligibleContracts = contractPrices
    .filter(
      (p) =>
        p.status === 'active' &&
        p.effectiveFrom <= form.businessDate &&
        (!p.effectiveTo || p.effectiveTo >= form.businessDate),
    )
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const activeContract = eligibleContracts.find(
    (p) =>
      p.sourceName.trim().toLowerCase() ===
        form.sourceName.trim().toLowerCase() &&
      p.settlementMode === form.settlementMode,
  );
  const manualPrice =
    canManageFinance && !priceMasked && touchedFields.has('unitPrice')
      ? Number(form.unitPrice) || 0
      : 0;
  const price = manualPrice || Number(activeContract?.unitPrice) || 0;
  const needsPrice =
    Boolean(form.sourceName.trim()) && !activeContract && !manualPrice;
  const reprice = useMutation({
    retry: false,
    mutationFn: (id: string) =>
      api.request<{ data: Weighbill }>({
        path: 'slag/weighbills/' + id + '/reprice',
        method: 'POST',
        json: {},
      }),
    onSuccess: () => {
      if (pendingOnly && page > 1 && list.data?.data.items.length === 1)
        setPage(page - 1);
      for (const key of [
        'slag-weighbills',
        'finance-summary',
        'finance-payables',
        'finance-costing',
        'finance-audit-logs',
      ])
        void queryClient.invalidateQueries({ queryKey: [key] });
      toaster.show({ type: 'success', title: t('handoff.repriced') });
    },
    onError: (error) =>
      toaster.show({
        type: 'error',
        title: error instanceof Error ? error.message : t('handoff.retryPrice'),
      }),
  });
  const resetOverride = () => {
    editsRef.current.delete('unitPrice');
    setTouchedFields(new Set(editsRef.current));
  };
  const previewNet = weightsValid
    ? Math.max(0, Math.round((gross - tare) * 1000) / 1000)
    : 0;
  const previewDry =
    weightsValid && moistureValid
      ? Math.round(previewNet * (1 - safeMoisture / 100) * 1000) / 1000
      : 0;
  const previewAmt = weightsValid
    ? Math.round(previewNet * price * 100) / 100
    : 0;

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
          warehouseId: form.warehouseId || rawSlagWarehouseDefault || null,
          grossTons: gross,
          tareTons: tare,
          moisturePct: safeMoisture,
          settlementMode: form.settlementMode,
          unitPrice: manualPrice,
          autoSettlement: form.autoSettlement,
          notes: form.notes.trim() || null,
        },
      }),
    onSuccess: (res) => {
      playSuccessFeedback();
      if (keepOpenAfterSave) resetTicket(nextTruck(form));
      else setOpen(false);
      setKeepOpenAfterSave(false);
      void queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      toaster.show({
        type: 'success',
        title:
          res.data.pricingState === 'pending'
            ? t('handoff.savedPending', { no: res.data.weighbillNo })
            : t('production.weighbillUi.createdToast', {
                no: res.data.weighbillNo,
              }),
      });
    },
    onError: (err) => {
      playErrorFeedback();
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
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['slag-weighbills'] });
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
      if (!voidRow) throw new Error(t('production.weighbillUi.noRowSelected'));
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
          warehouseId: rawSlagWarehouseDefault || null,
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

  const handleCreate = (e: FormEvent, saveAndNext = false) => {
    e.preventDefault();
    if (create.isPending) return;
    setFormSubmitted(true);
    setKeepOpenAfterSave(saveAndNext);
    if (
      !subjectId ||
      !form.businessDate ||
      !form.plateNo.trim() ||
      !form.sourceName.trim() ||
      !weightsValid
    ) {
      const formElement = (e.target as HTMLElement).closest('form');
      requestAnimationFrame(() =>
        formElement
          ?.querySelector<HTMLInputElement>('[aria-invalid=true]')
          ?.focus(),
      );
      if (!subjectId || !form.businessDate) {
        toaster.show({
          type: 'error',
          title: t('production.weighbillUi.validationWeightsError'),
        });
      }
      return;
    }
    if (!moistureValid || price < 0) {
      playErrorFeedback();
      toaster.show({
        type: 'error',
        title: t('production.weighbillUi.validationMoistureError'),
      });
      return;
    }
    if (
      !isOnline ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    ) {
      const payload = {
        subjectId,
        unitId: units.find((u) => u.subjectId === subjectId)?.id ?? null,
        businessDate: form.businessDate,
        plateNo: form.plateNo.trim(),
        sourceName: form.sourceName.trim(),
        skuId: form.skuId || slagSkuDefault || null,
        warehouseId: form.warehouseId || rawSlagWarehouseDefault || null,
        grossTons: gross,
        tareTons: tare,
        moisturePct: safeMoisture,
        settlementMode: form.settlementMode,
        unitPrice: manualPrice,
        autoSettlement: form.autoSettlement,
        notes: form.notes.trim() || null,
      };
      setOfflineQueue(
        enqueueOfflineItem(
          'weighbills',
          payload,
          `${form.plateNo.trim()} · ${previewNet}t`,
        ),
      );
      playSuccessFeedback();
      if (saveAndNext) resetTicket(nextTruck(form));
      else setOpen(false);
      toaster.show({
        type: 'info',
        title: t('enterprise.frontline.queuedOffline'),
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

  const rawItems = list.data?.data.items;
  const items = useMemo(() => rawItems ?? [], [rawItems]);
  const lastByPlate = useMemo(() => {
    const map = new Map<string, Weighbill>();
    for (const row of items) {
      if (row.status === 'void') continue;
      const key = row.plateNo.trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, row);
    }
    return map;
  }, [items]);
  const lastBySource = useMemo(() => {
    const map = new Map<string, Weighbill>();
    for (const row of items) {
      if (row.status === 'void') continue;
      const key = row.sourceName.trim();
      if (key && !map.has(key)) map.set(key, row);
    }
    return map;
  }, [items]);
  const plateSuggestions = useMemo(
    () =>
      Array.from(
        new Set(items.map((r) => r.plateNo.trim()).filter(Boolean)),
      ).slice(0, 30),
    [items],
  );
  const sourceSuggestions = useMemo(
    () =>
      Array.from(
        new Set([
          ...contractPrices.map((p) => p.sourceName.trim()).filter(Boolean),
          ...items.map((r) => r.sourceName.trim()).filter(Boolean),
        ]),
      ).slice(0, 40),
    [contractPrices, items],
  );
  const markTouched = (field: string) => {
    editsRef.current.add(field);
    setTouchedFields(new Set(editsRef.current));
  };
  const plantDefaultsQuery = useQuery({
    retry: false,
    enabled: Boolean(subjectId && canCreateWeighbill),
    staleTime: 60_000,
    queryKey: ['slag-plate-defaults-plant', subjectId],
    queryFn: ({ signal }) =>
      api.request<{
        data?: {
          plantDefaults?: {
            moisturePct: number;
            settlementMode: 'disposal_fee' | 'purchase_cost';
            unitPrice: number | null;
            warehouseId: string | null;
            skuId: string | null;
          } | null;
        };
      }>({
        path: 'slag/weighbills/plate-defaults',
        query: { subjectId },
        signal,
      }),
  });

  useEffect(() => {
    const lookup = lookupRef.current;
    return () => {
      lookup.id++;
      if (plateLookupRef.current) clearTimeout(plateLookupRef.current);
    };
  }, []);

  const handlePlateChange = (value: string) => {
    const normalized = value.trim().toUpperCase();
    const id = ++lookupRef.current.id;
    if (plateLookupRef.current) clearTimeout(plateLookupRef.current);
    const matched = lastByPlate.get(normalized);
    if (!touchedFields.has('sourceName')) resetOverride();
    const initial = initialTicketRef.current;
    setForm((cur) =>
      applyPlate(
        cur,
        initial,
        touchedFields,
        value,
        matched,
        companyWarehouses,
      ),
    );
    setAutoFillHint(matched ? 'plate' : '');
    if (matched || !subjectId || normalized.length < 4) return;
    plateLookupRef.current = setTimeout(() => {
      void api
        .request<{ data?: { plateMatch?: PlateDefaults | null } }>({
          path: 'slag/weighbills/plate-defaults',
          query: { subjectId, plateNo: normalized },
        })
        .then((res) => {
          const pm = res.data?.plateMatch;
          if (!pm || lookupRef.current.id !== id) return;
          const fields = new Set(editsRef.current);
          setForm((cur) =>
            applyPlate(cur, initial, fields, value, pm, companyWarehouses),
          );
          setAutoFillHint('plate');
        })
        .catch(() => undefined);
    }, 280);
  };
  const handleSourceChange = (value: string) => {
    const initial = initialTicketRef.current;
    markTouched('sourceName');
    resetOverride();
    const matched = lastBySource.get(value.trim());
    const contractMatch = eligibleContracts.find(
      (p) => p.sourceName.trim().toLowerCase() === value.trim().toLowerCase(),
    );
    if (!matched && !contractMatch) {
      setAutoFillHint('');
      setForm((cur) => ({
        ...cur,
        sourceName: value,
        unitPrice: '0',
        moisturePct: touchedFields.has('moisturePct')
          ? cur.moisturePct
          : initial.moisturePct,
        settlementMode: touchedFields.has('settlementMode')
          ? cur.settlementMode
          : initial.settlementMode,
      }));
      return;
    }
    setForm((cur) => {
      const nextMode = touchedFields.has('settlementMode')
        ? cur.settlementMode
        : (contractMatch?.settlementMode ??
          matched?.settlementMode ??
          initial.settlementMode);
      return {
        ...cur,
        sourceName: value,
        moisturePct: !touchedFields.has('moisturePct')
          ? String(matched?.moisturePct ?? initial.moisturePct)
          : cur.moisturePct,
        settlementMode: nextMode,
        unitPrice: '0',
      };
    });
    setAutoFillHint('source');
  };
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

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const allRows: Weighbill[] = [];
      let currentPage = 1;
      const chunkSize = 500;
      for (;;) {
        const res = await api.request<WeighbillListResult>({
          path: 'slag/weighbills',
          query: {
            ...(subjectId ? { subjectId } : {}),
            ...(pendingOnly ? { pricingState: 'pending' } : {}),
            ...(dateFrom ? { dateFrom } : {}),
            ...(dateTo ? { dateTo } : {}),
            ...(searchText.trim() ? { q: searchText.trim() } : {}),
            page: currentPage,
            pageSize: chunkSize,
          },
        });
        const batch = res.data.items ?? [];
        allRows.push(...batch);
        const totalRows = res.meta?.total ?? allRows.length;
        if (batch.length < chunkSize || allRows.length >= totalRows) break;
        currentPage += 1;
      }
      const csv = buildExcelCsv(
        allRows.map((row) => ({
          ...row,
          pricingLabel: t(
            row.pricingState === 'pending'
              ? 'handoff.pending'
              : row.pricingState === 'priced'
                ? 'handoff.priced'
                : 'handoff.unknown',
          ),
          ...(row.pricingState === 'pending'
            ? { amount: null, unitPrice: null }
            : {}),
        })),
        [
          { key: 'pricingLabel', label: t('handoff.priceState') },
          { key: 'weighbillNo', label: t('production.weighbillUi.colNo') },
          {
            key: 'businessDate',
            label: t('production.weighbillUi.fieldBusinessDate'),
          },
          { key: 'plateNo', label: t('production.weighbillUi.colPlate') },
          {
            key: 'sourceName',
            label: t('production.weighbillUi.colSourcePlant'),
          },
          { key: 'grossTons', label: t('production.weighbillUi.colGrossTons') },
          { key: 'tareTons', label: t('production.weighbillUi.colTareTons') },
          { key: 'netTons', label: t('production.weighbillUi.colNetTons') },
          {
            key: 'moisturePct',
            label: t('production.weighbillUi.colMoisture'),
          },
          { key: 'dryTons', label: t('production.weighbillUi.colDryTons') },
          {
            key: 'settlementMode',
            label: t('production.weighbillUi.colMode'),
            value: (r) =>
              r.settlementMode === 'disposal_fee'
                ? t('production.weighbillUi.modeDisposal')
                : t('production.weighbillUi.modePurchase'),
          },
          ...(priceMasked
            ? []
            : [
                {
                  key: 'unitPrice' as const,
                  label: t('production.weighbillUi.colUnitPrice'),
                },
                {
                  key: 'amount' as const,
                  label: t('production.weighbillUi.colAmount'),
                },
              ]),
          {
            key: 'status',
            label: t('production.weighbillUi.colStatus'),
            value: (r) =>
              r.status === 'void'
                ? t('production.weighbillUi.statusVoid')
                : t('production.weighbillUi.statusActive'),
          },
          { key: 'notes', label: t('production.weighbillUi.colNotes') },
        ],
      );
      downloadCsvFile(
        `${t('production.weighbillUi.exportFilePrefix')}-${businessDate()}.csv`,
        csv,
      );
    } catch (err) {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExporting(false);
    }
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
    <PageContainer className='performance-board space-y-4'>
      <PageHeader
        title={t('production.weighbillUi.title')}
        description={
          canCreateWeighbill
            ? t('production.weighbillUi.description')
            : canCreateInbound
              ? t('production.weighbillUi.warehouseHint')
              : canManageContractPrices
                ? t('production.weighbillUi.financeHint')
                : t('production.weighbillUi.viewHint')
        }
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
              disabled={items.length === 0 || exporting}
              onClick={() => void handleExportCsv()}
            >
              <Download className='size-4' />
              {exporting
                ? t('common.exporting')
                : t('production.weighbillUi.exportExcel')}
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
            {canManageContractPrices ? (
              <Button
                variant='outline'
                disabled={!subjectId}
                onClick={() => setPricesOpen(true)}
              >
                <FileSpreadsheet className='size-4' />
                {t('production.weighbillUi.contractPricesBtn')}
              </Button>
            ) : null}
            {canCreateWeighbill ? (
              <Button
                disabled={!subjectId}
                onClick={() => {
                  const defaults = plantDefaultsQuery.data?.data?.plantDefaults;
                  const ticket = newTicket(businessDate());
                  resetTicket({
                    ...ticket,
                    moisturePct: String(
                      defaults?.moisturePct ?? ticket.moisturePct,
                    ),
                    settlementMode:
                      defaults?.settlementMode ?? ticket.settlementMode,
                    warehouseId:
                      companyWarehouses.find(
                        (w) => w.id === defaults?.warehouseId,
                      )?.id ?? rawSlagWarehouseDefault,
                    skuId:
                      skus.find((s) => s.id === defaults?.skuId)?.id ??
                      slagSkuDefault,
                  });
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
        canManage={
          canCreateWeighbill || canCreateInbound || canManageContractPrices
        }
      />

      {!isOnline || offlineQueue.length > 0 ? (
        <Alert>
          <WifiOff className='size-4' />
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>
              {!isOnline
                ? t('enterprise.frontline.offlineBanner')
                : t('enterprise.frontline.offlineQueueCount', {
                    count: offlineQueue.length,
                  })}
            </span>
            {offlineQueue.length > 0 ? (
              <Button
                size='sm'
                variant='outline'
                disabled={!isOnline || syncingOffline}
                onClick={() => void syncOfflineQueue()}
              >
                <CloudUpload className='size-3.5' />
                {t('enterprise.frontline.syncOfflineNow')} (
                {offlineQueue.length})
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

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
        <Button
          size='sm'
          variant={pendingOnly ? 'default' : 'outline'}
          aria-pressed={pendingOnly}
          onClick={() => {
            const next = new URLSearchParams(params);
            if (pendingOnly) next.delete('pricingState');
            else next.set('pricingState', 'pending');
            setPage(1);
            setParams(next);
          }}
        >
          {t(pendingOnly ? 'handoff.allBills' : 'handoff.pending')}
        </Button>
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

      <div
        data-metric-strip=''
        className='grid grid-cols-2 gap-3 xl:grid-cols-4'
      >
        <Card>
          <CardContent className='py-3 max-sm:px-3'>
            <div className='text-xs text-muted-foreground'>
              {t('production.weighbillUi.kpiTrips')}
            </div>
            <div
              data-metric-value=''
              className='mt-1 text-2xl font-semibold tabular-nums'
            >
              {summary.count}{' '}
              <small>{t('production.weighbillUi.tripUnit')}</small>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-3 max-sm:px-3'>
            <div className='text-xs text-muted-foreground'>
              {t('production.weighbillUi.kpiNetTons')}
            </div>
            <div
              data-metric-value=''
              className='mt-1 text-2xl font-semibold tabular-nums'
            >
              {summary.netTons.toLocaleString()}{' '}
              <small>{t('production.weighbillUi.tonUnit')}</small>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-3 max-sm:px-3'>
            <div className='text-xs text-muted-foreground'>
              {t('production.weighbillUi.kpiDryTons')}
            </div>
            <div
              data-metric-value=''
              className='mt-1 text-2xl font-semibold tabular-nums'
            >
              {summary.dryTons.toLocaleString()}{' '}
              <small>{t('production.weighbillUi.tonUnit')}</small>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className='py-3 max-sm:px-3'>
            <div className='text-xs text-muted-foreground'>
              {priceMasked
                ? t('production.weighbillUi.kpiAvgMoisture')
                : t('production.weighbillUi.kpiSettlement')}
            </div>
            <div
              data-metric-value=''
              className='mt-1 text-2xl font-semibold tabular-nums'
            >
              {priceMasked ? (
                summary.netTons > 0 ? (
                  `${(((summary.netTons - summary.dryTons) / summary.netTons) * 100).toFixed(1)}%`
                ) : (
                  '—'
                )
              ) : (
                <>
                  ¥{summary.disposalFeeAmount.toLocaleString()}
                  {summary.purchaseCostAmount > 0 ? (
                    <span className='ml-2 text-sm font-normal text-muted-foreground'>
                      / {t('production.weighbillUi.purchaseShortPrefix')} ¥
                      {summary.purchaseCostAmount.toLocaleString()}
                    </span>
                  ) : null}
                </>
              )}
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
                  {t('production.weighbillUi.colNoDate')}
                </TableHead>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colPlateSource')}
                </TableHead>
                <TableHead className='whitespace-nowrap text-right'>
                  {t('production.weighbillUi.colWeight')}
                </TableHead>
                <TableHead className='whitespace-nowrap text-right'>
                  {priceMasked
                    ? t('production.weighbillUi.colMode')
                    : t('production.weighbillUi.colSettlement')}
                </TableHead>
                <TableHead className='whitespace-nowrap'>
                  {t('production.weighbillUi.colStatus')}
                </TableHead>
                <TableHead className='whitespace-nowrap text-right'>
                  {t('production.weighbillUi.colActions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className='py-10 text-center text-sm text-muted-foreground'
                  >
                    <Scale className='mx-auto mb-2 size-6 opacity-50' />
                    {hasFilters
                      ? t('production.weighbillUi.noResults')
                      : pendingOnly
                        ? t('handoff.noPending')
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
                      <TableCell className='align-top'>
                        <div className='font-mono text-xs font-medium'>
                          {row.weighbillNo}
                        </div>
                        <div className='mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground'>
                          <span>{row.businessDate}</span>
                          <StatusBadge
                            tone={
                              row.sourceChannel === 'device'
                                ? 'info'
                                : 'neutral'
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
                        </div>
                      </TableCell>
                      <TableCell className='max-w-[200px] align-top'>
                        <div className='font-medium'>{row.plateNo}</div>
                        <div
                          className='truncate text-xs text-muted-foreground'
                          title={row.sourceName}
                        >
                          {row.sourceName}
                        </div>
                      </TableCell>
                      <TableCell className='text-right align-top tabular-nums'>
                        <div data-figure='key'>
                          {row.netTons}{' '}
                          <small>{t('production.weighbillUi.tonUnit')}</small>
                        </div>
                        <div className='text-xs text-muted-foreground'>
                          {t('production.weighbillUi.dryShort', {
                            dry: row.dryTons,
                            moisture: row.moisturePct,
                          })}
                        </div>
                      </TableCell>
                      <TableCell className='text-right align-top tabular-nums'>
                        <div className='flex justify-end'>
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
                        </div>
                        {row.pricingState === 'pending' ? (
                          !isVoid && (
                            <div className='mt-1 grid gap-1 text-xs'>
                              <StatusBadge tone='warning'>
                                {t('handoff.pending')}
                              </StatusBadge>
                              <span>
                                {t(
                                  row.businessDate < businessDate()
                                    ? 'handoff.late'
                                    : 'handoff.owner',
                                )}
                              </span>
                              {canManageFinance && (
                                <Button
                                  variant='outline'
                                  size='sm'
                                  disabled={reprice.isPending}
                                  onClick={() => reprice.mutate(row.id)}
                                >
                                  {t('handoff.retryPrice')}
                                </Button>
                              )}
                              {reprice.isError &&
                                reprice.variables === row.id && (
                                  <span className='max-w-48 whitespace-normal text-destructive'>
                                    {reprice.error instanceof Error
                                      ? reprice.error.message
                                      : t('handoff.fixPrice')}
                                  </span>
                                )}
                            </div>
                          )
                        ) : !priceMasked && row.amount !== null ? (
                          <div className='mt-0.5' data-figure='key'>
                            ¥{Number(row.amount).toLocaleString()}
                            {Number(row.amount) === 0 &&
                              !row.pricingState &&
                              !isVoid && (
                                <div className='text-xs'>
                                  {t('handoff.legacy')}
                                </div>
                              )}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className='align-top'>
                        <div className='flex flex-col items-start gap-1'>
                          <StatusBadge
                            tone={isVoid ? 'warning' : 'success'}
                            size='sm'
                          >
                            {isVoid
                              ? t('production.weighbillUi.statusVoid')
                              : t('production.weighbillUi.statusActive')}
                          </StatusBadge>
                          {!isVoid && row.stockDocumentUpdatedAt && (
                            <span className='text-xs text-muted-foreground'>
                              {t('handoff.updated', {
                                time: new Date(
                                  row.stockDocumentUpdatedAt,
                                ).toLocaleString(undefined, {
                                  timeZone: 'Asia/Shanghai',
                                  month: '2-digit',
                                  day: '2-digit',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                }),
                              })}
                            </span>
                          )}
                          {!isVoid &&
                            row.sourceChannel === 'device' &&
                            !row.stockDocumentId && (
                              <StatusBadge tone='warning' size='sm'>
                                {t(
                                  'production.weighbillUi.awaitingInboundDraft',
                                )}
                              </StatusBadge>
                            )}
                          {!isVoid && row.stockDocumentId ? (
                            <StatusBadge tone='info' size='sm'>
                              {t(
                                row.stockDocumentStatus === 'posted'
                                  ? 'production.inboundPostedBadge'
                                  : row.stockDocumentStatus === 'cancelled'
                                    ? 'handoff.cancelled'
                                    : row.stockDocumentStatus === 'draft'
                                      ? 'production.weighbillUi.inboundDraftBadge'
                                      : 'handoff.checkStock',
                              )}
                            </StatusBadge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className='text-right align-top'>
                        <div className='inline-flex items-center justify-end gap-1'>
                          <Button
                            size='sm'
                            variant='ghost'
                            className='px-2'
                            title={t('production.weighbillUi.printTooltip')}
                            onClick={() =>
                              printWeighbillTicket(
                                t,
                                i18n.language,
                                row,
                                priceMasked,
                              )
                            }
                          >
                            <Printer className='size-3.5' />
                            {t('production.weighbillUi.actionPrint')}
                          </Button>
                          {!isVoid ? (
                            row.stockDocumentId ? (
                              canViewInbounds ? (
                                <Link
                                  className='px-1.5 text-xs text-primary hover:underline'
                                  to={`/functions/warehouse/inbounds/${row.stockDocumentId}${companySuffix}`}
                                >
                                  {t('production.weighbillUi.viewInbound')}
                                </Link>
                              ) : null
                            ) : canCreateInbound ? (
                              <Button
                                size='sm'
                                variant='outline'
                                className='px-2'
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
                              className='px-2 text-destructive hover:text-destructive'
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
          {totalWeighbills > pageSize ? (
            <div className='flex items-center justify-between border-t px-4 py-2.5 text-sm'>
              <span className='text-muted-foreground'>
                {t('common.pageSummary', {
                  page,
                  pages: totalWeighbillPages,
                  total: totalWeighbills,
                })}
              </span>
              <div className='flex items-center gap-2'>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t('common.prevPage')}
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={page >= totalWeighbillPages}
                  onClick={() =>
                    setPage((p) => Math.min(totalWeighbillPages, p + 1))
                  }
                >
                  {t('common.nextPage')}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Create weighbill dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>
              {t('production.weighbillUi.createDialogTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('production.weighbillUi.createDialogDesc')}
              {form.sourceName && !form.plateNo && (
                <span className='block font-medium'>{t('handoff.keep')}</span>
              )}
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            onSubmit={(e) => handleCreate(e, false)}
            className='flex min-h-0 flex-col gap-3'
          >
            <div className='grid min-h-0 gap-3 overflow-y-auto px-1 py-1 sm:grid-cols-2 max-sm:[&_input:not([type=checkbox])]:min-h-10 max-sm:[&_select]:min-h-10'>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.fieldBusinessDate')}
                </span>
                <Input
                  type='date'
                  value={form.businessDate}
                  aria-invalid={formSubmitted && !form.businessDate}
                  onChange={(e) => {
                    resetOverride();
                    setForm({
                      ...form,
                      businessDate: e.target.value,
                      unitPrice: '0',
                    });
                  }}
                  required
                />
              </label>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.fieldPlate')}
                </span>
                <Input
                  list='weighbill-plate-suggestions'
                  placeholder={t('production.weighbillUi.platePlaceholder')}
                  value={form.plateNo}
                  aria-invalid={formSubmitted && !form.plateNo.trim()}
                  onChange={(e) => handlePlateChange(e.target.value)}
                  required
                />
                <datalist id='weighbill-plate-suggestions'>
                  {plateSuggestions.map((plate) => (
                    <option key={plate} value={plate} />
                  ))}
                </datalist>
                {formSubmitted && !form.plateNo.trim() ? (
                  <span className='text-xs text-destructive'>
                    {t('production.weighbillUi.plateRequiredError')}
                  </span>
                ) : null}
              </label>
              {autoFillHint ? (
                <p className='text-xs text-primary sm:col-span-2'>
                  {autoFillHint === 'plate'
                    ? t('production.weighbillUi.autoFillPlateHint')
                    : t('production.weighbillUi.autoFillSourceHint')}
                </p>
              ) : null}
              <label className='grid gap-1 text-sm sm:col-span-2'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.fieldSourcePlant')}
                </span>
                <Input
                  list='weighbill-source-suggestions'
                  placeholder={t(
                    'production.weighbillUi.sourcePlantPlaceholder',
                  )}
                  value={form.sourceName}
                  aria-invalid={formSubmitted && !form.sourceName.trim()}
                  onChange={(e) => handleSourceChange(e.target.value)}
                  required
                />
                <datalist id='weighbill-source-suggestions'>
                  {sourceSuggestions.map((src) => (
                    <option key={src} value={src} />
                  ))}
                </datalist>
                {formSubmitted && !form.sourceName.trim() ? (
                  <span className='text-xs text-destructive'>
                    {t('production.weighbillUi.sourceRequiredError')}
                  </span>
                ) : null}
              </label>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.fieldGrossTons')}
                </span>
                <Input
                  type='number'
                  inputMode='decimal'
                  step='0.001'
                  min='0'
                  value={form.grossTons}
                  aria-invalid={
                    (formSubmitted ||
                      Boolean(form.grossTons && form.tareTons)) &&
                    !grossValid
                  }
                  onChange={(e) =>
                    setForm({ ...form, grossTons: e.target.value })
                  }
                  required
                />
                {(formSubmitted || Boolean(form.grossTons && form.tareTons)) &&
                !grossValid ? (
                  <span className='text-xs text-destructive'>
                    {t('production.weighbillUi.grossRequiredError')}
                  </span>
                ) : null}
              </label>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.fieldTareTons')}
                </span>
                <Input
                  type='number'
                  inputMode='decimal'
                  step='0.001'
                  min='0'
                  value={form.tareTons}
                  aria-invalid={
                    (formSubmitted ||
                      Boolean(form.grossTons && form.tareTons)) &&
                    !tareValid
                  }
                  onChange={(e) => {
                    markTouched('tareTons');
                    setForm({ ...form, tareTons: e.target.value });
                  }}
                  required
                />
                {(formSubmitted || Boolean(form.grossTons && form.tareTons)) &&
                !tareValid ? (
                  <span className='text-xs text-destructive'>
                    {t('production.weighbillUi.tareRequiredError')}
                  </span>
                ) : null}
              </label>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.fieldMoisture')}
                </span>
                <Input
                  type='number'
                  step='0.1'
                  min='0'
                  max='80'
                  value={form.moisturePct}
                  aria-invalid={!moistureValid}
                  onChange={(e) => {
                    markTouched('moisturePct');
                    setForm({ ...form, moisturePct: e.target.value });
                  }}
                />
                {!moistureValid ? (
                  <span className='text-xs text-destructive'>
                    {t('production.weighbillUi.moistureRangeError')}
                  </span>
                ) : null}
              </label>
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.colMode')}
                </span>
                <select
                  className={nativeSelectClass}
                  value={form.settlementMode}
                  onChange={(e) => {
                    markTouched('settlementMode');
                    const nextMode = e.target.value as
                      'disposal_fee' | 'purchase_cost';
                    resetOverride();
                    setForm({
                      ...form,
                      settlementMode: nextMode,
                      unitPrice: '0',
                    });
                  }}
                >
                  <option value='disposal_fee'>
                    {t('production.weighbillUi.modeDisposalLong')}
                  </option>
                  <option value='purchase_cost'>
                    {t('production.weighbillUi.modePurchaseLong')}
                  </option>
                </select>
              </label>
              {!priceMasked ? (
                <label className='grid gap-1 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('production.weighbillUi.colUnitPrice')}
                  </span>
                  <Input
                    type='number'
                    step='0.01'
                    readOnly={!canManageFinance}
                    value={
                      touchedFields.has('unitPrice')
                        ? form.unitPrice
                        : (activeContract?.unitPrice ?? '')
                    }
                    onChange={(e) => {
                      markTouched('unitPrice');
                      setForm({ ...form, unitPrice: e.target.value });
                    }}
                  />
                </label>
              ) : null}
              <label className='grid gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.fieldWarehouse')}
                </span>
                <select
                  className={nativeSelectClass}
                  value={form.warehouseId}
                  onChange={(e) => {
                    markTouched('warehouseId');
                    setForm({ ...form, warehouseId: e.target.value });
                  }}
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
              <label className='grid gap-1 text-sm sm:col-span-2'>
                <span className='text-muted-foreground'>
                  {t('production.weighbillUi.fieldNotes')}
                </span>
                <Input
                  placeholder={t('production.weighbillUi.notesPlaceholder')}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </label>
              <div className='rounded-md bg-muted/40 px-3 py-2 text-xs sm:col-span-2'>
                {activeContract && !manualPrice && (
                  <p className='font-medium'>{t('handoff.matched')}</p>
                )}
                {needsPrice && (
                  <p className='font-medium'>{t('handoff.pendingHint')}</p>
                )}
                {needsPrice
                  ? t('handoff.weights', { net: previewNet, dry: previewDry })
                  : priceMasked
                    ? t('production.weighbillUi.livePreviewMasked', {
                        net: previewNet,
                        dry: previewDry,
                      })
                    : t('production.weighbillUi.livePreview', {
                        net: previewNet,
                        dry: previewDry,
                        amount: previewAmt.toLocaleString(),
                      })}
              </div>
              {needsPrice ? (
                <span className='text-xs sm:col-span-2'>
                  {t('handoff.automatic')}
                </span>
              ) : (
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
              )}
            </div>
            <DialogFooter className='shrink-0 bg-background max-sm:grid max-sm:grid-cols-2 max-sm:[&>button:last-child]:col-span-2'>
              <Button
                type='button'
                variant='outline'
                onClick={() => setOpen(false)}
              >
                {t('production.weighbillUi.cancel')}
              </Button>
              <Button
                type='button'
                variant='secondary'
                className='min-h-11 sm:min-h-8'
                disabled={create.isPending}
                onClick={(e) => handleCreate(e, true)}
              >
                {t('production.weighbillUi.saveAndNextBtn')}
              </Button>
              <Button
                type='submit'
                className='min-h-11 sm:min-h-8'
                disabled={create.isPending}
              >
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
      <SlagSourcePricesDialog
        open={pricesOpen}
        onOpenChange={setPricesOpen}
        subjectId={subjectId}
        canManage={canManageContractPrices}
      />
    </PageContainer>
  );
}
