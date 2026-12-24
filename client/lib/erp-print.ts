import { escapeHtml, printHtmlVoucher } from './data-exchange.js';

export interface PrintableOrderLine {
  lineNo?: number;
  skuCode?: string;
  skuName?: string;
  spec?: string;
  unitName?: string;
  quantity?: string | number | null;
  unitPrice?: string | number | null;
  amount?: string | number | null;
  notes?: string | null;
}

export interface PrintableDocumentInput {
  docTitle: string;
  code: string;
  statusLabel: string;
  companyName?: string;
  partnerLabel?: string;
  partnerName?: string;
  warehouseName?: string;
  occurredOn?: string;
  deliveryOn?: string;
  currency?: string;
  totalAmount?: string | null;
  notes?: string | null;
  lines: readonly PrintableOrderLine[];
  labels: {
    code: string;
    status: string;
    company: string;
    warehouse: string;
    date: string;
    deliveryDate: string;
    colNo: string;
    colCode: string;
    colName: string;
    colUnit: string;
    colQty: string;
    colPrice: string;
    colAmount: string;
    colNotes: string;
    total: string;
    notes: string;
    printedAt: string;
    signPrepared: string;
    signApproved: string;
    signCounterparty: string;
    signDate: string;
  };
  locale: string;
}

/**
 * Prints a clean A4 Purchase Order, Sales Order, Delivery Note, Receipt Note,
 * Transfer, or Stock Count voucher using the isolated iframe printer.
 */
export function printExecutionDocument(doc: PrintableDocumentInput): void {
  const showMoney = doc.lines.some(
    (l) =>
      (l.unitPrice !== undefined &&
        l.unitPrice !== null &&
        l.unitPrice !== '') ||
      (l.amount !== undefined && l.amount !== null && l.amount !== ''),
  );
  const L = doc.labels;

  const metaPairs: [string, string][] = [
    [L.code, doc.code || '—'],
    [L.status, doc.statusLabel || '—'],
    ...(doc.companyName
      ? [[L.company, doc.companyName] as [string, string]]
      : []),
    ...(doc.partnerName && doc.partnerLabel
      ? [[doc.partnerLabel, doc.partnerName] as [string, string]]
      : []),
    ...(doc.warehouseName
      ? [[L.warehouse, doc.warehouseName] as [string, string]]
      : []),
    ...(doc.occurredOn ? [[L.date, doc.occurredOn] as [string, string]] : []),
    ...(doc.deliveryOn
      ? [[L.deliveryDate, doc.deliveryOn] as [string, string]]
      : []),
  ];

  const body = `
    <div class="voucher-header">
      <h1 class="voucher-title">${escapeHtml(doc.docTitle)}</h1>
      <div class="voucher-sub">${escapeHtml(L.printedAt)}: ${escapeHtml(new Date().toLocaleString(doc.locale))}</div>
    </div>
    <div class="meta-grid">
      ${metaPairs
        .map(
          ([k, v]) =>
            `<div class="meta-item"><span class="meta-label">${escapeHtml(k)}：</span><span>${escapeHtml(v)}</span></div>`,
        )
        .join('')}
    </div>
    <table class="voucher-lines">
      <thead>
        <tr>
          <th style="width:42px">${escapeHtml(L.colNo)}</th>
          <th>${escapeHtml(L.colCode)}</th>
          <th>${escapeHtml(L.colName)}</th>
          <th>${escapeHtml(L.colUnit)}</th>
          <th class="num">${escapeHtml(L.colQty)}</th>
          ${showMoney ? `<th class="num">${escapeHtml(L.colPrice)}</th><th class="num">${escapeHtml(L.colAmount)}</th>` : ''}
          <th>${escapeHtml(L.colNotes)}</th>
        </tr>
      </thead>
      <tbody>
        ${doc.lines
          .map(
            (line, i) => `
          <tr>
            <td data-label="${escapeHtml(L.colNo)}">${escapeHtml(line.lineNo ?? i + 1)}</td>
            <td data-label="${escapeHtml(L.colCode)}">${escapeHtml(line.skuCode ?? '—')}</td>
            <td data-label="${escapeHtml(L.colName)}"><span>${escapeHtml(line.skuName ?? '—')}${line.spec ? ` <small>(${escapeHtml(line.spec)})</small>` : ''}</span></td>
            <td data-label="${escapeHtml(L.colUnit)}">${escapeHtml(line.unitName ?? '—')}</td>
            <td class="num" data-label="${escapeHtml(L.colQty)}">${escapeHtml(line.quantity ?? '—')}</td>
            ${
              showMoney
                ? `<td class="num" data-label="${escapeHtml(L.colPrice)}">${escapeHtml(line.unitPrice ?? '—')}</td><td class="num" data-label="${escapeHtml(L.colAmount)}">${escapeHtml(line.amount ?? '—')}</td>`
                : ''
            }
            <td data-label="${escapeHtml(L.colNotes)}">${escapeHtml(line.notes ?? '')}</td>
          </tr>`,
          )
          .join('')}
      </tbody>
    </table>
    ${
      doc.totalAmount
        ? `<div style="text-align:right;margin-top:8px;font-weight:700;font-size:13px">${escapeHtml(L.total)}：${escapeHtml(doc.totalAmount)} ${escapeHtml(doc.currency ?? '')}</div>`
        : ''
    }
    ${
      doc.notes
        ? `<div style="margin-top:10px;font-size:12px"><strong>${escapeHtml(L.notes)}：</strong>${escapeHtml(doc.notes)}</div>`
        : ''
    }
    <div class="sign-grid">
      <div class="sign-item">${escapeHtml(L.signPrepared)}</div>
      <div class="sign-item">${escapeHtml(L.signApproved)}</div>
      <div class="sign-item">${escapeHtml(L.signCounterparty)}</div>
      <div class="sign-item">${escapeHtml(L.signDate)}</div>
    </div>
  `;

  printHtmlVoucher(`${doc.docTitle} - ${doc.code}`, body);
}

export interface PrintableWorkPermitInput {
  title: string;
  permitNo: string;
  permitType: string;
  status: string;
  location: string;
  workContent: string;
  startAt: string;
  endAt: string;
  applicantName: string;
  approverName: string;
  safetyMeasures: string;
  labels: {
    permitNo: string;
    type: string;
    status: string;
    location: string;
    window: string;
    applicant: string;
    approver: string;
    content: string;
    safetyMeasures: string;
    printedAt: string;
    signApplicant: string;
    signSafety: string;
    signApprover: string;
    signClosure: string;
  };
  locale: string;
}

/** Prints a standardized on-site HSE Hazardous Work Permit (动火/受限空间/高处作业票). */
export function printHseWorkPermit(p: PrintableWorkPermitInput): void {
  const L = p.labels;
  const body = `
    <div class="voucher-header">
      <h1 class="voucher-title">${escapeHtml(p.title)}</h1>
      <div class="voucher-sub">${escapeHtml(L.printedAt)}: ${escapeHtml(new Date().toLocaleString(p.locale))}</div>
    </div>
    <div class="meta-grid">
      <div class="meta-item"><span class="meta-label">${escapeHtml(L.permitNo)}：</span><span>${escapeHtml(p.permitNo)}</span></div>
      <div class="meta-item"><span class="meta-label">${escapeHtml(L.type)}：</span><span>${escapeHtml(p.permitType)}</span></div>
      <div class="meta-item"><span class="meta-label">${escapeHtml(L.status)}：</span><span>${escapeHtml(p.status)}</span></div>
      <div class="meta-item"><span class="meta-label">${escapeHtml(L.location)}：</span><span>${escapeHtml(p.location)}</span></div>
      <div class="meta-item"><span class="meta-label">${escapeHtml(L.window)}：</span><span>${escapeHtml(p.startAt)} ~ ${escapeHtml(p.endAt)}</span></div>
      <div class="meta-item"><span class="meta-label">${escapeHtml(L.applicant)}：</span><span>${escapeHtml(p.applicantName || '—')}</span></div>
      <div class="meta-item"><span class="meta-label">${escapeHtml(L.approver)}：</span><span>${escapeHtml(p.approverName || '—')}</span></div>
    </div>
    <div style="border:1px solid #111;padding:10px;margin-top:8px;font-size:12px">
      <div style="font-weight:700;margin-bottom:4px">${escapeHtml(L.content)}</div>
      <div style="white-space:pre-wrap">${escapeHtml(p.workContent || '—')}</div>
    </div>
    <div style="border:1px solid #111;padding:10px;margin-top:8px;font-size:12px">
      <div style="font-weight:700;margin-bottom:4px">${escapeHtml(L.safetyMeasures)}</div>
      <div style="white-space:pre-wrap">${escapeHtml(p.safetyMeasures || '—')}</div>
    </div>
    <div class="sign-grid">
      <div class="sign-item">${escapeHtml(L.signApplicant)}</div>
      <div class="sign-item">${escapeHtml(L.signSafety)}</div>
      <div class="sign-item">${escapeHtml(L.signApprover)}</div>
      <div class="sign-item">${escapeHtml(L.signClosure)}</div>
    </div>
  `;
  printHtmlVoucher(`${p.title} - ${p.permitNo}`, body);
}
