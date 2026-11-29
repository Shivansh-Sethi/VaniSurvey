// Generated with qStack
import { ValidationError } from '../lib/errors.js';

/**
 * Minimal, dependency-free .xlsx support: enough to read XLSForm workbooks (shared strings, inline strings,
 * numbers, booleans) and to write simple ones (for the downloadable example form).
 */

export const XLSX_LIMITS = Object.freeze({ maxFileBytes: 2_000_000, maxEntryBytes: 10_000_000, maxEntries: 200, maxRows: 2000 });

const fail = (msg) => new ValidationError(msg, { userMessage: `Could not read the form file: ${msg}` });

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const decoder = new TextDecoder('utf-8');

// Raw DEFLATE is wrapped as gzip using the CRC-32 and size the zip directory already records, because
// DecompressionStream('gzip') is far more widely supported than 'deflate-raw' (older Android Chrome, Node 18).
function asGzip(data, crc, size) {
  const out = new Uint8Array(10 + data.length + 8);
  out.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
  out.set(data, 10);
  const dv = new DataView(out.buffer);
  dv.setUint32(10 + data.length, crc, true);
  dv.setUint32(14 + data.length, size >>> 0, true);
  return out;
}

async function inflateRaw(data, crc, declaredSize) {
  if (declaredSize > XLSX_LIMITS.maxEntryBytes) throw fail('a part of the file is too large');
  const stream = new Blob([asGzip(data, crc, declaredSize)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > XLSX_LIMITS.maxEntryBytes) {
      await reader.cancel();
      throw fail('a part of the file is too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** Reads a ZIP archive's entries via its central directory. @returns {Promise<Map<string, Uint8Array>>} */
export async function readZip(bytes, wanted = () => true) {
  if (bytes.length > XLSX_LIMITS.maxFileBytes) throw fail('file is larger than 2 MB');
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw fail('not an .xlsx (zip) file');
  const count = u16(bytes, eocd + 10);
  if (count > XLSX_LIMITS.maxEntries) throw fail('too many parts');
  let p = u32(bytes, eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (u32(bytes, p) !== 0x02014b50) throw fail('corrupt zip directory');
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const crc = u32(bytes, p + 16);
    const compSize = u32(bytes, p + 20);
    const rawSize = u32(bytes, p + 24);
    const nameLen = u16(bytes, p + 28);
    const extraLen = u16(bytes, p + 30);
    const commentLen = u16(bytes, p + 32);
    const localOffset = u32(bytes, p + 42);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name)) continue;
    if (flags & 1) throw fail('encrypted files are not supported');
    const lNameLen = u16(bytes, localOffset + 26);
    const lExtraLen = u16(bytes, localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const data = bytes.subarray(start, start + compSize);
    if (method === 0) files.set(name, data);
    else if (method === 8) files.set(name, await inflateRaw(data, crc, rawSize));
    else throw fail(`unsupported compression method ${method}`);
  }
  return files;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeXml(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\s${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : null;
};

const textOf = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join('');

function columnIndex(ref) {
  const letters = ref.match(/^[A-Z]+/)?.[0] || 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSheet(xml, shared) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)) {
    if (rows.length >= XLSX_LIMITS.maxRows) throw fail(`more than ${XLSX_LIMITS.maxRows} rows in a sheet`);
    const row = [];
    for (const c of rowMatch[1].matchAll(/<c ([^>]*)>([\s\S]*?)<\/c>/g)) {
      const head = c[1];
      const body = c[2];
      const ref = attr(head, 'r');
      const idx = ref ? columnIndex(ref) : row.length;
      const type = attr(head, 't');
      const v = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1];
      let value = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = textOf(body);
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (v !== undefined) value = decodeXml(v);
      row[idx] = value;
    }
    rows.push(Array.from(row, (x) => x ?? ''));
  }
  return rows;
}

/**
 * Parses an .xlsx workbook into sheets of string rows.
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {Promise<Record<string, string[][]>>} sheet name (lower-cased) -> rows
 */
export async function readXlsx(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const files = await readZip(bytes, (n) => n.startsWith('xl/') && n.endsWith('.xml') || n.endsWith('.rels'));
  const text = (name) => (files.has(name) ? decoder.decode(files.get(name)) : null);
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw fail('missing workbook (is this an Excel .xlsx file?)');
  const rels = text('xl/_rels/workbook.xml.rels') || '';
  const targets = Object.fromEntries([...rels.matchAll(/<Relationship [^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const shared = [...(text('xl/sharedStrings.xml') || '').matchAll(/<si [^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const sheets = {};
  for (const s of workbook.matchAll(/<sheet [^>]*>/g)) {
    const name = attr(s[0], 'name');
    const rid = attr(s[0], 'r:id');
    let target = targets[rid];
    if (!name || !target) continue;
    target = target.replace(/^\/?xl\//, '');
    const xml = text(`xl/${target}`);
    if (xml) sheets[name.trim().toLowerCase()] = parseSheet(xml, shared);
  }
  return sheets;
}

// --- writing (stored, uncompressed) ---

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBytes = enc.encode(name);
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0, true);
    dv.setUint16(14, crc, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const cen = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cen.set(nameBytes, 46);
    parts.push(local, data);
    central.push(cen);
    offset += local.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cenSize, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const a of all) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

const escXml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const colName = (i) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/**
 * Builds an .xlsx workbook (inline strings, no styles) from named sheets of rows.
 * @param {Record<string, (string|number)[][]>} sheets
 * @returns {Uint8Array}
 */
export function writeXlsx(sheets) {
  const names = Object.keys(sheets);
  const sheetXml = (rows) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${
    rows.map((r, ri) => `<row r="${ri + 1}">${
      r.map((val, ci) => {
        if (val === '' || val === null || val === undefined) return '';
        const ref = `${colName(ci)}${ri + 1}`;
        return typeof val === 'number'
          ? `<c r="${ref}"><v>${val}</v></c>`
          : `<c r="${ref}" t="inlineStr"><is><t>${escXml(val)}</t></is></c>`;
      }).join('')
    }</row>`).join('')
  }</sheetData></worksheet>`;
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${
    names.map((n, i) => `<sheet name="${escXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
  }</sheets></workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
    names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
  }</Relationships>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${
    names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
  }</Types>`;
  const entries = [
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rootRels],
    ['xl/workbook.xml', workbookXml],
    ['xl/_rels/workbook.xml.rels', relsXml],
    ...names.map((n, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheets[n])]),
  ];
  return zip(entries);
}