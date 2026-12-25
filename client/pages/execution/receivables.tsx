import {
  matchesReceipt,
  paymentIdentity,
  paymentIssue,
  receiptReference,
} from './payment-entry.js';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { ApiClientError, useApiClient, useToaster } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { Download, Printer } from 'lucide-react';
import { PageContainer } from '#components/page-container';
import { DatePicker } from '#components/date-picker';
import {
  buildExcelCsv,
  downloadCsvFile,
  escapeHtml,
  printHtmlVoucher,
} from '#lib/data-exchange';
import { businessDate } from '#lib/business-date';
import { PageHeader } from '#components/page-header';
import { ReadOnlyNotice } from '#components/read-only-notice';
import { StatusBadge } from '#components/status-badge';
import { usePageFieldVisibility } from '#components/page-field-visibility';
import { useDocumentAccess } from '#hooks/use-document-access';
import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { Textarea } from '#components/ui/textarea';
import {
  EmptyState,
  ErrorNotice,
  Loading,
  Pagination,
  ReferencePicker,
  StaticSelect,
} from './controls.js';
import {
  ui,
  useExecutionQuery,
  useExecutionRefresh,
  useRequestKey,
} from './hooks.js';

type Choice = { id: string; code: string; name: string };
type Receivable = {
  id: string;
  customerId: string;
  orderId: string;
  documentId: string;
  amount: string;
  currency: string;
  paidAmount: string;
  outstanding: string;
  shipmentOutstanding?: string | null;
  status: string;
  dueDate: string | null;
  invoiceReference?: string | null;
  version: number;
  priced: boolean;
  customer: Choice | null;
  order: Choice | null;
  document: Choice | null;
  sku?: Choice | null;
};
type Payment = {
  id: string;
  amount: string;
  paidAt: string;
  method: string;
  reference: string | null;
  note: string | null;
};
type Page = { data: Receivable[]; meta: { total: number } };
type Detail = { data: Receivable & { payments: Payment[] } };
type CollectionResponse = { data: { payment: Payment; replayed: boolean } };

const tone = (status: string) =>
  status === 'paid'
    ? ('success' as const)
    : status === 'partially_paid'
      ? ('info' as const)
      : status === 'void'
        ? ('warning' as const)
        : ('neutral' as const);

const formatAmount = (value: string | null | undefined, locale: string) => {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
};

export default function ReceivablesPage() {
  const { t, i18n } = useTranslation(),
    [params] = useSearchParams(),
    subjectId = params.get('subjectId') ?? '',
    today = businessDate(),
    [status, setStatus] = useState(''),
    [customerId, setCustomerId] = useState(''),
    [customer, setCustomer] = useState<Choice | null>(null),
    [page, setPage] = useState(1),
    [detailId, setDetailId] = useState(() => params.get('id') ?? ''),
    [paymentOpen, setPaymentOpen] = useState(false),
    [editRow, setEditRow] = useState<Receivable | null>(null),
    [editAmount, setEditAmount] = useState(''),
    [invoice, setInvoice] = useState(''),
    [editDueDate, setEditDueDate] = useState(''),
    [editNote, setEditNote] = useState(''),
    [amount, setAmount] = useState(''),
    [paidAt, setPaidAt] = useState(() => businessDate()),
    [method, setMethod] = useState('bank_transfer'),
    [reference, setReference] = useState(''),
    [note, setNote] = useState(''),
    [pending, setPending] = useState(false),
    [exporting, setExporting] = useState(false),
    [formError, setFormError] = useState<unknown>(),
    [paymentError, setPaymentError] = useState(''),
    api = useApiClient(),
    toast = useToaster(),
    refresh = useExecutionRefresh(),
    { can: canFinanceManage } = useCan({
      resource: { type: 'settings', id: 'finance' },
      action: 'manage',
    }),
    canWrite = canFinanceManage;
  const list = useExecutionQuery<Page>(
    'sales/receivables',
    {
      subjectId,
      ...(status ? { status } : {}),
      ...(customerId ? { customerId } : {}),
      page,
      pageSize: 20,
    },
    Boolean(subjectId),
  );
  const detail = useExecutionQuery<Detail>(
    `sales/receivables/${detailId}`,
    {},
    Boolean(subjectId && detailId),
  );
  const openEdit = async () => {
    const loaded = await detail.refetch();
    const row = loaded.data?.data;
    if (loaded.isError || !row || row.status === 'void' || row.id !== detailId)
      return;
    setEditAmount(row.priced ? row.amount : '');
    setEditDueDate(row.dueDate ?? '');
    setInvoice(row.invoiceReference ?? '');
    setEditNote('');
    setFormError(undefined);
    setEditRow({ ...row });
  };
  const submitEdit = async () => {
    const row = editRow;
    if (!row || row.id !== detailId) return;
    setPending(true);
    setFormError(undefined);
    try {
      await api.request({
        path: `sales/receivables/${detailId}`,
        method: 'PATCH',
        json: {
          ...(!row.priced && editAmount.trim()
            ? { amount: editAmount.trim() }
            : {}),
          version: row.version,
          ...(pageFields.writable('sales.receivable', 'dueDate')
            ? { dueDate: editDueDate.trim() || null }
            : {}),
          ...(pageFields.writable('sales.receivable', 'invoiceReference') &&
          invoice.trim() !== (row.invoiceReference ?? '')
            ? { invoiceReference: invoice.trim() || null }
            : {}),
          ...(editNote.trim() ? { note: editNote.trim() } : {}),
        },
      });
      setEditRow(null);
      void refresh();
      toast.show({ type: 'success', title: t(ui('receivables.updatedToast')) });
    } catch (error) {
      setFormError(error);
    } finally {
      setPending(false);
    }
  };
  const openPayment = () => {
    setAmount(detail.data?.data.outstanding ?? '');
    setPaidAt(businessDate());
    setMethod('bank_transfer');
    setReference('');
    setNote('');
    setPaymentError('');
    setPaymentOpen(true);
  };
  const paymentKey = useRequestKey();
  const submittingPaymentRef = useRef(false);
  const row = detail.data?.data;
  const issue = paymentIssue(amount, row?.outstanding ?? '');
  const referenceKey = receiptReference(reference);
  const registered = referenceKey
    ? row?.payments.find(
        (item) => receiptReference(item.reference) === referenceKey,
      )
    : undefined;
  const canSubmitPayment =
    canWrite &&
    !pending &&
    !issue &&
    Boolean(paidAt && referenceKey) &&
    !registered;
  const submitPayment = async () => {
    if (
      !row ||
      row.id !== detailId ||
      submittingPaymentRef.current ||
      !canSubmitPayment
    )
      return;
    submittingPaymentRef.current = true;
    setPending(true);
    setPaymentError('');
    try {
      const input = {
        amount: amount.trim(),
        paidAt,
        method,
        reference: reference.trim(),
        note: note.trim() || null,
      };
      const requestKey = paymentKey.for(paymentIdentity(detailId, input));
      const path = `sales/receivables/${detailId}`;
      let receipt: Payment;
      let replayed = false;
      try {
        const result = await api.request<CollectionResponse>({
          path: `${path}/payments`,
          method: 'POST',
          json: { ...input, requestKey },
        });
        receipt = result.data.payment;
        replayed = result.data.replayed;
      } catch (error) {
        if (
          error instanceof ApiClientError &&
          error.status >= 400 &&
          error.status < 500
        ) {
          if (
            error.reason === 'SALES_PAYMENT_REFERENCE_CONFLICT' ||
            error.reason === 'SALES_PAYMENT_KEY_REUSED'
          ) {
            setPaymentError(ui('receivables.referenceConflict'));
            void detail.refetch();
          } else if (error.reason === 'PERIOD_CLOSED') {
            setPaymentError(ui('periodClosed'));
          } else if (error.reason === 'SALES_PAYMENT_EXCEEDS') {
            setPaymentError(ui('paymentExceeds'));
            void detail.refetch();
          } else {
            setPaymentError(
              ui(
                error.status === 403
                  ? 'restricted'
                  : error.status === 401
                    ? 'sessionEnded'
                    : 'failed',
              ),
            );
          }
          return;
        }
        // A lost response is not a failed posting. Read back once without
        // resubmitting, and only confirm a single, exact business match.
        const check = await api.request<Detail>({ path }).catch(() => null);
        const matches =
          check?.data.id === detailId
            ? check.data.payments.filter(
                (item) => receiptReference(item.reference) === referenceKey,
              )
            : [];
        if (matches.length !== 1 || !matchesReceipt(matches[0], input)) {
          setPaymentError(
            matches.length
              ? ui('receivables.referenceConflict')
              : 'handoff.retryPayment',
          );
          return;
        }
        receipt = matches[0];
        replayed = true;
      }
      paymentKey.reset();
      setPaymentOpen(false);
      toast.show({
        type: 'success',
        title: t(ui(replayed ? 'receivables.recovered' : 'receivables.saved')),
        description: t(ui('receivables.receipt'), { id: receipt.id }),
      });
      void refresh();
    } finally {
      submittingPaymentRef.current = false;
      setPending(false);
    }
  };
  const pageFields = usePageFieldVisibility('sales-receivables');
  const canViewShipment = useDocumentAccess('outbounds');
  const canViewOrder = useDocumentAccess('salesOrders');
  const showField = (field: string) =>
    pageFields.visible('sales.receivable', field);
  const isOverdue = (row: Receivable) =>
    Boolean(
      row.dueDate &&
      row.status !== 'paid' &&
      row.status !== 'void' &&
      Number(row.outstanding) > 0 &&
      row.dueDate < today,
    );
  const sourceNumber = (row: Receivable, kind: 'document' | 'order') => {
    const code = row[kind]?.code;
    const shipment = kind === 'document';
    const id = shipment ? row.documentId : row.orderId;
    if (!code || !showField(shipment ? 'documentId' : 'orderId')) return '—';
    if (!id || !subjectId || !(shipment ? canViewShipment : canViewOrder))
      return code;
    const route = shipment ? 'warehouse/outbounds' : 'sales/orders';
    return (
      <Link
        to={`/functions/${route}/${encodeURIComponent(id)}?subjectId=${encodeURIComponent(subjectId)}`}
        className='font-medium text-primary underline-offset-4 hover:underline'
      >
        {code}
      </Link>
    );
  };
  const fetchAllReceivables = async (): Promise<Receivable[]> => {
    const all: Receivable[] = [];
    let currentPage = 1;
    const chunkSize = 100;
    for (;;) {
      const res = await api.request<Page>({
        path: 'sales/receivables',
        query: {
          subjectId,
          ...(status ? { status } : {}),
          ...(customerId ? { customerId } : {}),
          page: currentPage,
          pageSize: chunkSize,
        },
      });
      const batch = res.data ?? [];
      all.push(...batch);
      if (batch.length < chunkSize || all.length >= res.meta.total) break;
      currentPage += 1;
    }
    return all;
  };
  return (
    <PageContainer>
      <PageHeader
        title={t(ui('receivables.title'))}
        description={t(ui('receivables.description'))}
        actions={
          <div className='flex items-center gap-2'>
            <Button
              variant='outline'
              size='sm'
              disabled={!list.data?.data.length || exporting}
              onClick={() => {
                void (async () => {
                  setExporting(true);
                  try {
                    const rows = await fetchAllReceivables();
                    const csv = buildExcelCsv(rows, [
                      {
                        key: 'documentId',
                        label: t(ui('receivables.document')),
                        value: (r) => r.document?.code ?? '—',
                      },
                      {
                        key: 'orderId',
                        label: t(ui('receivables.order')),
                        value: (r) => r.order?.code ?? '—',
                      },
                      {
                        key: 'customerId',
                        label: t(ui('receivables.customer')),
                        value: (r) => r.customer?.name ?? '—',
                      },
                      { key: 'amount', label: t(ui('receivables.amount')) },
                      { key: 'paidAmount', label: t(ui('receivables.paid')) },
                      {
                        key: 'outstanding',
                        label: t(ui('receivables.outstanding')),
                      },
                      { key: 'dueDate', label: t(ui('receivables.dueDate')) },
                      {
                        key: 'status',
                        label: t(ui('receivables.status')),
                        value: (r) => t(ui(`receivableStatus.${r.status}`)),
                      },
                    ]);
                    downloadCsvFile(
                      `${t(ui('receivables.exportFilename'))}-${today}.csv`,
                      csv,
                    );
                  } catch (err) {
                    toast.show({
                      type: 'error',
                      title: err instanceof Error ? err.message : String(err),
                    });
                  } finally {
                    setExporting(false);
                  }
                })();
              }}
            >
              <Download className='size-4' />
              {exporting
                ? t('common.exporting')
                : t(ui('receivables.exportExcel'))}
            </Button>
            <Button
              variant='outline'
              size='sm'
              disabled={!list.data?.data.length || exporting}
              onClick={() => {
                void (async () => {
                  setExporting(true);
                  try {
                    const rows = await fetchAllReceivables();
                    const statementTitle = t(ui('receivables.statementTitle'));
                    const body = `
                      <div class="voucher-header">
                        <h1 class="voucher-title">${escapeHtml(statementTitle)}</h1>
                        <div class="voucher-sub">${escapeHtml(t(ui('receivables.printedAt')))}: ${escapeHtml(new Date().toLocaleString(i18n.language))}</div>
                      </div>
                      <table>
                        <thead>
                          <tr>
                            <th>${escapeHtml(t(ui('receivables.document')))}</th>
                            <th>${escapeHtml(t(ui('receivables.customer')))}</th>
                            <th class="num">${escapeHtml(t(ui('receivables.amount')))}</th>
                            <th class="num">${escapeHtml(t(ui('receivables.paid')))}</th>
                            <th class="num">${escapeHtml(t(ui('receivables.outstanding')))}</th>
                            <th>${escapeHtml(t(ui('receivables.status')))}</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${rows
                            .map(
                              (r) => `<tr>
                                <td>${escapeHtml(r.document?.code ?? '—')}</td>
                                <td>${escapeHtml(r.customer?.name ?? '—')}</td>
                                <td class="num">${escapeHtml(formatAmount(r.amount, i18n.language))} ${escapeHtml(r.currency)}</td>
                                <td class="num">${escapeHtml(formatAmount(r.paidAmount, i18n.language))}</td>
                                <td class="num">${escapeHtml(formatAmount(r.outstanding, i18n.language))}</td>
                                <td>${escapeHtml(t(ui(`receivableStatus.${r.status}`)))}</td>
                              </tr>`,
                            )
                            .join('')}
                        </tbody>
                      </table>
                      <div class="sign-grid">
                        <div class="sign-item">${escapeHtml(t(ui('receivables.signSales')))}</div>
                        <div class="sign-item">${escapeHtml(t(ui('receivables.signFinance')))}</div>
                        <div class="sign-item">${escapeHtml(t(ui('receivables.signCustomer')))}</div>
                        <div class="sign-item">${escapeHtml(t(ui('receivables.signDate')))}</div>
                      </div>
                    `;
                    printHtmlVoucher(statementTitle, body);
                  } catch (err) {
                    toast.show({
                      type: 'error',
                      title: err instanceof Error ? err.message : String(err),
                    });
                  } finally {
                    setExporting(false);
                  }
                })();
              }}
            >
              <Printer className='size-4' />
              {t(ui('receivables.printStatement'))}
            </Button>
          </div>
        }
      />
      <ReadOnlyNotice canManage={canWrite} />
      <div className='flex flex-wrap items-end gap-3'>
        <div className='flex w-52 flex-col gap-1.5'>
          <Label>{t(ui('receivables.status'))}</Label>
          <StaticSelect
            label={t(ui('receivables.status'))}
            value={status}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            items={[
              { value: '', label: t(ui('receivables.allStatuses')) },
              { value: 'open', label: t(ui('receivableStatus.open')) },
              {
                value: 'partially_paid',
                label: t(ui('receivableStatus.partially_paid')),
              },
              { value: 'paid', label: t(ui('receivableStatus.paid')) },
              { value: 'void', label: t(ui('receivableStatus.void')) },
            ]}
          />
        </div>
        <div className='w-72'>
          <ReferencePicker
            label={t(ui('receivables.customer'))}
            value={customerId}
            selected={customer}
            queryPath='sales/receivables/partnerOptions'
            query={{ subjectId }}
            onChange={(id, item) => {
              setCustomerId(id);
              setCustomer(item ?? null);
              setPage(1);
            }}
          />
        </div>
      </div>
      {list.error ? (
        <ErrorNotice error={list.error} retry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <Loading />
      ) : !list.data?.data.length ? (
        status || customerId ? (
          <EmptyState type='noMatches' />
        ) : (
          <div className='flex min-h-48 flex-col items-center justify-center rounded-lg border px-6 py-10 text-center'>
            <p className='text-sm font-medium'>
              {t(ui('receivables.emptyTitle'))}
            </p>
            <p className='mt-1 text-sm text-muted-foreground'>
              {t(ui('receivables.emptyHint'))}
            </p>
          </div>
        )
      ) : (
        <>
          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  {showField('documentId') && (
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('receivables.document'))}
                    </TableHead>
                  )}
                  <TableHead className='whitespace-nowrap'>
                    {t(ui('receivables.material'))}
                  </TableHead>
                  {showField('customerId') && (
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('receivables.customer'))}
                    </TableHead>
                  )}
                  {showField('amount') && (
                    <TableHead className='whitespace-nowrap text-right'>
                      {t(ui('receivables.amount'))}
                    </TableHead>
                  )}
                  {showField('paid') && (
                    <TableHead className='whitespace-nowrap text-right'>
                      {t(ui('receivables.paid'))}
                    </TableHead>
                  )}
                  {showField('outstanding') && (
                    <TableHead className='whitespace-nowrap text-right'>
                      {t(ui('receivables.outstanding'))}
                    </TableHead>
                  )}
                  {showField('dueDate') && (
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('receivables.dueDate'))}
                    </TableHead>
                  )}
                  {showField('status') && (
                    <TableHead className='whitespace-nowrap'>
                      {t(ui('receivables.status'))}
                    </TableHead>
                  )}
                  <TableHead className='sticky right-0 z-10 bg-hover text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]'>
                    <span className='sr-only'>
                      {t(ui('receivables.detail'))}
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.data.map((row) => (
                  <TableRow key={row.id}>
                    {showField('documentId') && (
                      <TableCell
                        className='max-w-44 truncate font-mono text-xs'
                        title={
                          row.document?.code ||
                          (showField('orderId') ? row.order?.code : undefined)
                        }
                      >
                        {sourceNumber(
                          row,
                          row.document?.code ? 'document' : 'order',
                        )}
                      </TableCell>
                    )}
                    <TableCell className='whitespace-nowrap font-medium'>
                      {row.sku ? row.sku.name : '—'}
                    </TableCell>
                    {showField('customerId') && (
                      <TableCell
                        className='max-w-52'
                        title={
                          row.customer
                            ? row.customer.code
                              ? `${row.customer.name} (${row.customer.code})`
                              : row.customer.name
                            : undefined
                        }
                      >
                        {row.customer ? (
                          <div className='min-w-0'>
                            <div className='truncate font-medium'>
                              {row.customer.name}
                            </div>
                            {row.customer.code ? (
                              <div className='truncate font-mono text-xs text-muted-foreground'>
                                {row.customer.code}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    )}
                    {showField('amount') && (
                      <TableCell
                        data-figure='key'
                        className='whitespace-nowrap text-right tabular-nums'
                      >
                        {formatAmount(row.amount, i18n.language)} {row.currency}
                      </TableCell>
                    )}
                    {showField('paid') && (
                      <TableCell
                        data-figure='value'
                        className='whitespace-nowrap text-right tabular-nums'
                      >
                        {formatAmount(row.paidAmount, i18n.language)}{' '}
                        {row.currency}
                      </TableCell>
                    )}
                    {showField('outstanding') && (
                      <TableCell
                        data-figure='key'
                        className='whitespace-nowrap text-right tabular-nums'
                      >
                        {row.shipmentOutstanding != null && (
                          <div className='font-semibold text-primary'>
                            {t('handoff.shipment', {
                              amount: formatAmount(
                                row.shipmentOutstanding,
                                i18n.language,
                              ),
                              currency: row.currency,
                            })}
                          </div>
                        )}
                        {row.shipmentOutstanding != null && t('handoff.line')}{' '}
                        {formatAmount(row.outstanding, i18n.language)}{' '}
                        {row.currency}
                      </TableCell>
                    )}
                    {showField('dueDate') && (
                      <TableCell className='whitespace-nowrap tabular-nums'>
                        <div className='flex items-center gap-1.5'>
                          <span>
                            {row.dueDate ||
                              (Number(row.outstanding) > 0
                                ? t('handoff.noDue')
                                : '—')}
                          </span>
                          {isOverdue(row) && (
                            <Badge variant='destructive'>
                              {t(ui('receivables.overdue'))}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                    )}
                    {showField('status') && (
                      <TableCell className='whitespace-nowrap'>
                        <StatusBadge tone={tone(row.status)}>
                          {t(ui(`receivableStatus.${row.status}`))}
                        </StatusBadge>
                      </TableCell>
                    )}
                    <TableCell className='sticky right-0 z-10 whitespace-nowrap bg-card text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]'>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => setDetailId(row.id)}
                      >
                        {t(ui('receivables.detail'))}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            page={page}
            total={list.data.meta.total}
            pageSize={20}
            busy={list.isFetching}
            onPage={setPage}
          />
        </>
      )}
      <Dialog
        open={Boolean(detailId)}
        onOpenChange={(open) => {
          if (!open) setDetailId('');
        }}
      >
        <DialogContent className='grid-cols-1 gap-4 sm:max-w-2xl max-sm:p-4'>
          <DialogHeader>
            <DialogTitle>{t(ui('receivables.detailTitle'))}</DialogTitle>
            <DialogDescription>
              {t(ui('receivables.detailDescription'))}
            </DialogDescription>
          </DialogHeader>
          {detail.error ? (
            <ErrorNotice
              error={detail.error}
              retry={() => void detail.refetch()}
            />
          ) : detail.isLoading || !detail.data ? (
            <Loading />
          ) : (
            <div className='flex min-w-0 flex-col gap-4'>
              {showField('customerId') && row?.customer && (
                <div className='rounded-lg bg-muted/50 p-3'>
                  <div className='font-medium break-words'>
                    {row.customer.name}
                  </div>
                  {showField('outstanding') &&
                    row.shipmentOutstanding != null && (
                      <div className='mt-1 text-xs text-muted-foreground tabular-nums'>
                        {t('handoff.shipment', {
                          amount: formatAmount(
                            row.shipmentOutstanding,
                            i18n.language,
                          ),
                          currency: row.currency,
                        })}
                      </div>
                    )}
                </div>
              )}
              <div className='grid grid-cols-2 gap-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-3'>
                <div>
                  <div className='text-muted-foreground'>
                    {t(ui('receivables.document'))}
                  </div>
                  <div className='font-mono text-xs'>
                    {sourceNumber(detail.data.data, 'document')}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground'>
                    {t(ui('receivables.order'))}
                  </div>
                  <div className='font-mono text-xs'>
                    {sourceNumber(detail.data.data, 'order')}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground'>
                    {t(ui('receivables.material'))}
                  </div>
                  <div className='font-medium'>
                    {detail.data.data.sku
                      ? `${detail.data.data.sku.code} · ${detail.data.data.sku.name}`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground'>
                    {t(ui('receivables.status'))}
                  </div>
                  <StatusBadge tone={tone(detail.data.data.status)}>
                    {t(ui(`receivableStatus.${detail.data.data.status}`))}
                  </StatusBadge>
                </div>
                <div>
                  <div className='text-muted-foreground'>
                    {t(ui('receivables.dueDate'))}
                  </div>
                  <div className='flex items-center gap-1.5 tabular-nums'>
                    <span>{detail.data.data.dueDate ?? '—'}</span>
                    {isOverdue(detail.data.data) && (
                      <Badge variant='destructive'>
                        {t(ui('receivables.overdue'))}
                      </Badge>
                    )}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground'>
                    {t(ui('receivables.amount'))}
                  </div>
                  <div className='tabular-nums'>
                    {formatAmount(detail.data.data.amount, i18n.language)}{' '}
                    {detail.data.data.currency}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground'>
                    {t(ui('receivables.paid'))}
                  </div>
                  <div className='tabular-nums'>
                    {formatAmount(detail.data.data.paidAmount, i18n.language)}{' '}
                    {detail.data.data.currency}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground'>
                    {t(ui('receivables.outstanding'))}
                  </div>
                  <div className='tabular-nums'>
                    {formatAmount(detail.data.data.outstanding, i18n.language)}{' '}
                    {detail.data.data.currency}
                  </div>
                </div>
              </div>
              {!detail.data.data.priced ? (
                <p className='rounded-md border border-(--status-warning)/20 bg-(--status-warning-background) p-3 text-sm text-(--status-warning)'>
                  {t(ui('receivables.pricedMissing'))}
                </p>
              ) : null}
              <div className='flex flex-col gap-2'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <h3 className='text-sm font-medium'>
                    {t(ui('receivables.payments'))}
                    {showField('invoiceReference') &&
                      detail.data.data.invoiceReference && (
                        <span className='ml-3 break-all text-muted-foreground'>
                          {t(ui('receivables.invoiceReference'))} ·{' '}
                          {detail.data.data.invoiceReference}
                        </span>
                      )}
                  </h3>
                  <div className='flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:min-h-10 max-sm:[&>button]:flex-1'>
                    {canWrite && detail.data.data.status !== 'void' ? (
                      <Button
                        size='sm'
                        variant='outline'
                        disabled={pending || detail.isFetching}
                        onClick={() => void openEdit()}
                      >
                        {detail.data.data.priced
                          ? t(ui('receivables.editDueDate'))
                          : t(ui('receivables.editAmountAndDueDate'))}
                      </Button>
                    ) : null}
                    {canWrite &&
                    detail.data.data.status !== 'void' &&
                    detail.data.data.priced &&
                    Number(detail.data.data.outstanding) > 0 ? (
                      <Button
                        size='sm'
                        disabled={pending || detail.isFetching}
                        onClick={openPayment}
                      >
                        {t(ui('receivables.registerPayment'))}
                      </Button>
                    ) : null}
                  </div>
                </div>
                {!detail.data.data.payments.length ? (
                  <p className='text-sm text-muted-foreground'>
                    {t(ui('receivables.noPayments'))}
                  </p>
                ) : (
                  <>
                    <ul className='grid gap-2 sm:hidden'>
                      {detail.data.data.payments.map((payment) => (
                        <li
                          key={payment.id}
                          className='rounded-lg border p-3 text-sm'
                        >
                          <div className='flex flex-wrap justify-between gap-1 tabular-nums'>
                            <span>{payment.paidAt}</span>
                            <strong>
                              {formatAmount(payment.amount, i18n.language)}{' '}
                              {row?.currency}
                            </strong>
                          </div>
                          <div className='mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]'>
                            {['bank_transfer', 'cash', 'other'].includes(
                              payment.method,
                            )
                              ? t(ui(`receivables.methods.${payment.method}`))
                              : payment.method}
                            {payment.reference && ` · ${payment.reference}`}
                          </div>
                          <div className='mt-1 select-text text-xs text-muted-foreground [overflow-wrap:anywhere]'>
                            {t(ui('receivables.receipt'), { id: payment.id })}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <div className='hidden sm:block'>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t(ui('receivables.paidAt'))}</TableHead>
                            <TableHead>{t(ui('receivables.method'))}</TableHead>
                            <TableHead className='text-right'>
                              {t(ui('receivables.paymentAmount'))}
                            </TableHead>
                            <TableHead>
                              {t(ui('receivables.reference'))}
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {detail.data.data.payments.map((payment) => (
                            <TableRow key={payment.id}>
                              <TableCell>{payment.paidAt}</TableCell>
                              <TableCell>
                                {['bank_transfer', 'cash', 'other'].includes(
                                  payment.method,
                                )
                                  ? t(
                                      ui(
                                        `receivables.methods.${payment.method}`,
                                      ),
                                    )
                                  : payment.method}
                              </TableCell>
                              <TableCell
                                data-figure='key'
                                className='text-right tabular-nums'
                              >
                                {formatAmount(payment.amount, i18n.language)}{' '}
                                {detail.data?.data.currency}
                              </TableCell>
                              <TableCell className='max-w-60 select-text whitespace-normal [overflow-wrap:anywhere]'>
                                {payment.reference ?? '—'}
                                <div className='text-xs text-muted-foreground'>
                                  {t(ui('receivables.receipt'), {
                                    id: payment.id,
                                  })}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!editRow && editRow.id === detailId}
        onOpenChange={(v) => {
          if (!v && !pending) setEditRow(null);
        }}
      >
        <DialogContent className='flex flex-col overflow-hidden sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {editRow?.priced
                ? t(ui('receivables.editDueDateTitle'))
                : t(ui('receivables.editAmountTitle'))}
            </DialogTitle>
            <DialogDescription>
              {editRow?.priced
                ? t(ui('receivables.editDueDateDescription'))
                : t(ui('receivables.editAmountDescription'))}
            </DialogDescription>
          </DialogHeader>
          <div className='flex min-h-0 flex-col gap-4 overflow-y-auto'>
            {!editRow?.priced ? (
              <div className='flex flex-col gap-2'>
                <Label htmlFor='receivable-edit-amount'>
                  {t(ui('receivables.amount'))} ({editRow?.currency ?? 'CNY'})
                </Label>
                <Input
                  id='receivable-edit-amount'
                  inputMode='decimal'
                  value={editAmount}
                  onChange={(event) => setEditAmount(event.target.value)}
                  placeholder={t(ui('receivables.amountPlaceholder'))}
                />
              </div>
            ) : null}
            <div className='flex flex-col gap-2'>
              {pageFields.writable('sales.receivable', 'invoiceReference') && (
                <>
                  <Label htmlFor='receivable-invoice-reference'>
                    {t(ui('receivables.invoiceReference'))}
                  </Label>
                  <Input
                    id='receivable-invoice-reference'
                    value={invoice}
                    disabled={pending}
                    maxLength={200}
                    onChange={(e) => setInvoice(e.target.value)}
                  />
                  <p className='text-xs text-muted-foreground'>
                    {t(ui('receivables.invoiceHint'))}
                  </p>
                </>
              )}
              <Label htmlFor='receivable-edit-due'>
                {t(ui('receivables.dueDate'))}
              </Label>
              <DatePicker
                id='receivable-edit-due'
                label={t(ui('receivables.dueDate'))}
                value={editDueDate}
                onChange={setEditDueDate}
              />
            </div>
            <div className='flex flex-col gap-2'>
              <Label htmlFor='receivable-edit-note'>
                {t(ui('receivables.note'))}
              </Label>
              <Textarea
                id='receivable-edit-note'
                rows={2}
                maxLength={500}
                value={editNote}
                onChange={(event) => setEditNote(event.target.value)}
              />
            </div>
            {formError ? <ErrorNotice error={formError} /> : null}
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              disabled={pending}
              onClick={() => setEditRow(null)}
            >
              {t(ui('cancel'))}
            </Button>
            <Button
              disabled={
                pending ||
                (!editRow?.priced && !editAmount.trim() && !editDueDate.trim())
              }
              onClick={() => void submitEdit()}
            >
              {t(ui('save'))}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={paymentOpen}
        onOpenChange={(open) => {
          if (!pending) setPaymentOpen(open);
        }}
      >
        <DialogContent className='flex flex-col gap-3 overflow-hidden sm:max-w-lg max-sm:p-4'>
          <DialogHeader>
            <DialogTitle>{t(ui('receivables.registerPayment'))}</DialogTitle>
            <DialogDescription>
              {showField('customerId') && row?.customer?.name}
              {row?.sku && (
                <span className='block text-xs'>{row.sku.name}</span>
              )}
              {showField('documentId') && row?.document && (
                <span className='block break-all text-xs'>
                  {row.document.code}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className='flex min-h-0 flex-col gap-3 overflow-y-auto px-1 py-1'>
            <div className='flex flex-col gap-2'>
              <Label htmlFor='payment-amount'>
                {t(ui('receivables.paymentAmount'))}
              </Label>
              <Input
                id='payment-amount'
                inputMode='decimal'
                disabled={pending}
                value={amount}
                aria-invalid={Boolean(amount && issue)}
                aria-describedby='payment-balance'
                onChange={(event) => setAmount(event.target.value)}
              />
              {amount && issue && (
                <p role='alert' className='text-xs text-destructive'>
                  {t(`handoff.${issue}`)}
                </p>
              )}
              {detail.data?.data.outstanding ? (
                <p
                  id='payment-balance'
                  className='text-xs text-muted-foreground tabular-nums'
                >
                  {t(ui('receivables.outstandingHint'), {
                    amount: formatAmount(
                      detail.data.data.outstanding,
                      i18n.language,
                    ),
                    currency: detail.data.data.currency,
                  })}
                </p>
              ) : null}
            </div>
            <div className='flex flex-col gap-2'>
              <Label htmlFor='payment-date'>
                {t(ui('receivables.paidAt'))}
              </Label>
              <DatePicker
                id='payment-date'
                disabled={pending}
                label={t(ui('receivables.paidAt'))}
                value={paidAt}
                onChange={setPaidAt}
              />
            </div>
            <div className='flex flex-col gap-2'>
              <Label htmlFor='payment-method'>
                {t(ui('receivables.method'))}
              </Label>
              <StaticSelect
                id='payment-method'
                disabled={pending}
                label={t(ui('receivables.method'))}
                value={method}
                onChange={setMethod}
                items={['bank_transfer', 'cash', 'other'].map((value) => ({
                  value,
                  label: t(ui(`receivables.methods.${value}`)),
                }))}
              />
            </div>
            <div className='flex flex-col gap-2'>
              <Label htmlFor='payment-reference'>
                {t(ui('receivables.reference'))}
                <span className='text-destructive' aria-hidden='true'>
                  *
                </span>
              </Label>
              <Input
                id='payment-reference'
                required
                disabled={pending}
                aria-invalid={Boolean(registered)}
                aria-describedby='payment-reference-hint'
                maxLength={200}
                value={reference}
                onChange={(event) => {
                  setPaymentError('');
                  setReference(event.target.value);
                }}
              />
              {registered ? (
                <p
                  id='payment-reference-hint'
                  role='alert'
                  className='text-xs text-destructive [overflow-wrap:anywhere]'
                >
                  {t(ui('receivables.alreadyRegistered'), {
                    date: registered.paidAt,
                    amount: formatAmount(registered.amount, i18n.language),
                    currency: row?.currency,
                    id: registered.id,
                  })}
                </p>
              ) : (
                <p
                  id='payment-reference-hint'
                  className='text-xs text-muted-foreground'
                >
                  {t(ui('receivables.referenceHint'))}
                </p>
              )}
            </div>
            <div className='flex flex-col gap-2'>
              <Label htmlFor='payment-note'>{t(ui('receivables.note'))}</Label>
              <Textarea
                id='payment-note'
                disabled={pending}
                rows={2}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          </div>
          {paymentError && !registered ? (
            <p role='alert' className='text-xs text-destructive'>
              {t(paymentError)}
            </p>
          ) : null}
          <DialogFooter className='shrink-0 max-sm:grid max-sm:grid-cols-2 max-sm:[&>button]:min-h-11'>
            <Button
              disabled={pending}
              variant='outline'
              onClick={() => setPaymentOpen(false)}
            >
              {t(ui('cancel'))}
            </Button>
            <Button
              disabled={!canSubmitPayment}
              onClick={() => void submitPayment()}
            >
              {t(ui('save'))}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
