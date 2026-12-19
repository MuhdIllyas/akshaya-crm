// Reads the PDF that KSEB's "Know your bill" page gives. Fetching it: billSites.js.

import zlib from "zlib";

const ymd = (s) => {
  const m = /^\s*(\d{2})-(\d{2})-(\d{4})/.exec(s || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const rupees = (s) => (/^\s*-?[\d,]+\.\d{2}\s*$/.test(s || "") ? Number(s.replace(/,/g, "")) : null);

/** The texts of the PDF's first page as rows of cells, top to bottom. */
export function pdfRows(pdf) {
  const bin = pdf.toString("latin1");
  let page = null;
  for (const m of bin.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
    const at = m.index + m[0].length;
    try {
      const text = zlib.inflateSync(pdf.subarray(at, at + Number(m[1])), { maxOutputLength: 5_000_000 }).toString("latin1");
      if (text.includes(" Td [(")) { page = text; break; }
    } catch { /* a font or a picture */ }
  }
  if (!page) return [];
  const rows = new Map();
  for (const m of page.matchAll(/BT ([\d.]+) ([\d.]+) Td \[\(((?:\\.|[^\\)])*)\)\] TJ ET/g)) {
    const text = m[3].replace(/\\(.)/g, "$1").trim();
    if (!text) continue;
    const y = Math.round(Number(m[2]));
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push({ x: Number(m[1]), text });
  }
  return [...rows].sort((a, b) => b[0] - a[0]).map(([, cells]) => cells.sort((a, b) => a.x - b.x).map((c) => c.text));
}

/** { consumer, billDate, dueDate, total, payable } or null when the layout isn't the one we know. */
export function readKsebBill(pdf) {
  const rows = pdfRows(pdf);
  const after = (label) => {
    for (const r of rows) {
      const i = r.findIndex((c) => c.startsWith(label));
      if (i >= 0) return r.slice(i + 1);
    }
    return [];
  };
  const amount = (label) => {
    const cell = after(label).findLast((c) => rupees(c) !== null);
    return cell === undefined ? null : rupees(cell);
  };
  const bill = {
    consumer: after("Consumer#")[0]?.replace(/\D/g, "") || null,
    billDate: ymd(after("Bill Date")[0]),
    dueDate: ymd(after("Due Date")[0]),
    total: null,
    payable: amount("Net Payable"),
  };
  for (const r of rows) if (r.some((c) => c.startsWith("Total Amt."))) bill.total = rupees(r.at(-1));
  return bill.billDate && bill.dueDate && bill.payable !== null ? bill : null;
}
