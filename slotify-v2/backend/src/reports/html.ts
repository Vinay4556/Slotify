/** Printable HTML helpers (A4 landscape by default). Pure. Every text value is escaped. */
export const esc = (v: unknown): string => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function page(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
@page { size: A4 landscape; margin: 12mm; }
body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #111; }
h1 { font-size: 15px; margin: 0 0 4px; text-align: center; }
h2 { font-size: 12px; margin: 10px 0 4px; }
.meta { display: flex; justify-content: space-between; margin-bottom: 6px; }
table { border-collapse: collapse; width: 100%; margin-bottom: 8px; }
th, td { border: 1px solid #333; padding: 3px 4px; vertical-align: top; text-align: center; }
th { background: #e8e8e8; }
td.left, th.left { text-align: left; }
.lunch { background: #f2f2f2; writing-mode: vertical-rl; font-weight: bold; }
.legend td { text-align: left; }
.footer { margin-top: 10px; font-size: 10px; color: #444; }
</style></head><body>${body}</body></html>`;
}

export function table(headers: string[], rows: string[][], leftCols: number[] = []): string {
  const head = headers.map((h, i) => `<th class="${leftCols.includes(i) ? 'left' : ''}">${esc(h)}</th>`).join('');
  const body = rows.map(r => `<tr>${r.map((c, i) => `<td class="${leftCols.includes(i) ? 'left' : ''}">${c}</td>`).join('')}</tr>`).join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
