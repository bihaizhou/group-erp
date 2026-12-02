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
export function buildExcelCsv<T extends Record<string, unknown>>(
  rows: readonly T[],
  columns: readonly ExportColumn<T>[],
): string {
  const header = columns.map((col) => sanitizeCsvCell(col.label)).join(',');
  const lines = rows.map((row) =>
    columns
      .map((col) =>
        sanitizeCsvCell(col.value ? col.value(row) : row[col.key]),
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
 * Prints a clean, self-contained HTML voucher inside a hidden iframe so SPA
 * navigation and layout are completely unaffected.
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

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  };
  window.setTimeout(triggerPrint, 120);
}
