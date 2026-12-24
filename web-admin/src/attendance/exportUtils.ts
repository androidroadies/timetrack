export function sanitizeSpreadsheetCell(val: string | number | null | undefined): string {
  const str = String(val ?? '');
  // Neutralize formula injection even when preceded by leading whitespace/control chars
  if (/^[\s]*[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildCsvContent(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escape = (val: string | number | null | undefined) => {
    const str = sanitizeSpreadsheetCell(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [headers.map(escape).join(','), ...rows.map(r => r.map(escape).join(','))].join('\r\n');
}

export function buildExcelHtml(
  title: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): string {
  const ths = headers
    .map(h => `<th style="background:#f1f5f9;font-weight:bold;border:1px solid #cbd5e1;padding:6px;">${escapeHtml(sanitizeSpreadsheetCell(h))}</th>`)
    .join('');
  const trs = rows
    .map(r => `<tr>${r.map(c => `<td style="border:1px solid #cbd5e1;padding:6px;">${escapeHtml(sanitizeSpreadsheetCell(c))}</td>`).join('')}</tr>`)
    .join('');
  return `<html><head><meta charset="utf-8" /></head><body><h3>${escapeHtml(sanitizeSpreadsheetCell(title))}</h3><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></body></html>`;
}

export function exportToCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportToExcel(filename: string, title: string, headers: string[], rows: Array<Array<string | number>>) {
  const html = buildExcelHtml(title, headers, rows);
  const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.xls') ? filename : `${filename}.xls`;
  a.click();
  URL.revokeObjectURL(url);
}

export function printReport() {
  window.print();
}
