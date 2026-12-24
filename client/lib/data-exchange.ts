/**
 * Shared client utilities for ERP Excel-compatible CSV export, CSV template
 * download, RFC-4180 CSV parsing for bulk import, and clean voucher printing.
 */

export type ExportColumn<T> = {
  key: string;
  label: string;
  value?: (row: T) => string | number | null | undefined;
};

function sanitizeCsvCell(value: unknown): string {
  const raw =
    value == null
      ? ''
      : typeof value === 'string' ||
          typeof value === 'number' ||
          typeof value === 'boolean'
        ? String(value)
        : (JSON.stringify(value) ?? '');
  // Neutralize spreadsheet formula injection on non-numeric strings
  const safe =
    /^[=@\t\r]/.test(raw) || (/^[+-]/.test(raw) && Number.isNaN(Number(raw)))
      ? `'${raw}`
      : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Builds a UTF-8 CSV with BOM so Microsoft Excel opens Chinese headers without mojibake. */
export function buildExcelCsv<T extends object>(
  rows: readonly T[],
  columns: readonly ExportColumn<T>[],
): string {
  const header = columns.map((col) => sanitizeCsvCell(col.label)).join(',');
  const lines = rows.map((row) =>
    columns
      .map((col) =>
        sanitizeCsvCell(
          col.value
            ? col.value(row)
            : (row as Record<string, unknown>)[col.key],
        ),
      )
      .join(','),
  );
  return `\ufeff${[header, ...lines].join('\r\n')}\r\n`;
}

export function downloadCsvFile(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  anchor.rel = 'noopener';
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * RFC-4180 compliant CSV parser supporting UTF-8 BOM, quoted fields,
 * escaped quotes (`""`), and CRLF/LF line endings.
 */
export function parseCsvRecords(input: string): string[][] {
  const clean = input.replace(/^\ufeff/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

export function escapeHtml(value: unknown): string {
  const s =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : '';
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Shows an isolated preview. Print media keeps the original A4 table.
 */
export function printHtmlVoucher(title: string, bodyHtml: string): void {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Microsoft YaHei", "PingFang SC", "Helvetica Neue", Arial, sans-serif;
      color: #111827;
      font-size: 12px;
      line-height: 1.5;
      margin: 0;
    }
    .voucher-header {
      text-align: center;
      border-bottom: 2px solid #111827;
      padding-bottom: 8px;
      margin-bottom: 12px;
    }
    .voucher-title { font-size: 18px; font-weight: 700; letter-spacing: 2px; margin: 0; }
    .voucher-sub { font-size: 12px; color: #4b5563; margin-top: 4px; }
    .meta-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 8px;
      font-size: 12px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 8px 0 14px;
    }
    th, td {
      border: 1px solid #374151;
      padding: 6px 8px;
      text-align: left;
      vertical-align: middle;
    }
    th { background: #f3f4f6; font-weight: 600; width: 18%; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .sign-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
      margin-top: 24px;
      padding-top: 8px;
    }
    .sign-item { border-bottom: 1px solid #6b7280; padding-bottom: 4px; }
    .voucher-lines th { width: auto; }
    .voucher-lines td, .meta-item { overflow-wrap: anywhere; }
    @media screen and (max-width: 640px) {
      body { padding: 12px; font-size: 13px; overflow-wrap: anywhere; }
      .meta-item { margin: 3px 0; }
      .meta-label { color: #475569; }
      .voucher-lines, .voucher-lines tbody { display: block; }
      .voucher-lines thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
      .voucher-lines tr { display: block; margin-top: 10px; border: 1px solid #cbd5e1; border-radius: 8px; }
      .voucher-lines td {
        display: grid;
        grid-template-columns: minmax(0, 37%) minmax(0, 1fr);
        gap: 8px;
        padding: 6px 10px;
        border: none;
        text-align: right;
      }
      .voucher-lines td + td { border-top: 1px solid #eef2f6; }
      .voucher-lines td::before { content: attr(data-label); color: #475569; text-align: left; }
      .voucher-lines td:empty { display: none; }
      .sign-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    .stamp-void {
      color: #b91c1c;
      border: 2px solid #b91c1c;
      display: inline-block;
      padding: 2px 8px;
      font-weight: 700;
      margin-left: 8px;
    }
  </style>
</head>
<body>${bodyHtml}</body>
</html>`;

  // Non-blocking in-app print preview overlay so clicking Print never freezes
  // the browser tab with a synchronous OS modal before the user inspects the voucher.
  const existing = document.getElementById('erp-voucher-print-preview');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'erp-voucher-print-preview';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', title);
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.58);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;padding:16px;';

  const panel = document.createElement('div');
  panel.style.cssText =
    'background:#ffffff;color:#0f172a;border-radius:12px;width:min(920px,96vw);height:min(820px,92vh);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 48px rgba(0,0,0,0.28);';

  const header = document.createElement('div');
  header.style.cssText =
    'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px;border-bottom:1px solid #e2e8f0;background:#f8fafc;';

  const heading = document.createElement('div');
  heading.textContent = title;
  heading.style.cssText =
    'flex:1 1 260px;min-width:0;overflow-wrap:anywhere;font-size:14px;font-weight:600;';

  const btnGroup = document.createElement('div');
  btnGroup.style.cssText =
    'display:flex;align-items:center;gap:8px;white-space:nowrap;flex:none;margin-left:auto;';

  const printBtn = document.createElement('button');
  printBtn.type = 'button';
  printBtn.textContent = '打印 / 另存 PDF';
  printBtn.style.cssText =
    'min-height:40px;padding:0 14px;border-radius:6px;border:none;background:#1d4ed8;color:#ffffff;font-size:13px;font-weight:500;cursor:pointer;';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '关闭';
  closeBtn.style.cssText =
    'min-height:40px;padding:0 12px;border-radius:6px;border:1px solid #cbd5e1;background:#ffffff;color:#334155;font-size:13px;cursor:pointer;';

  const iframe = document.createElement('iframe');
  iframe.title = title;
  iframe.style.cssText =
    'flex:1;min-height:0;width:100%;border:0;background:#ffffff;';
  iframe.srcdoc = html;

  const cleanup = () => {
    window.removeEventListener('keydown', onKeyDown);
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKeyDown);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) cleanup();
  });
  closeBtn.addEventListener('click', cleanup);
  printBtn.addEventListener('click', () => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  });

  btnGroup.appendChild(printBtn);
  btnGroup.appendChild(closeBtn);
  header.appendChild(heading);
  header.appendChild(btnGroup);
  panel.appendChild(header);
  panel.appendChild(iframe);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);
}
