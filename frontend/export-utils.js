// HücreLab AI — Bağımsız CSV (UTF-8 BOM, ';') ve gerçek OOXML XLSX dışa aktarma modülü.
// Harici kütüphane veya CDN kullanmaz; formül enjeksiyonuna karşı korumalıdır.

const FORMULA_PREFIX_RE = /^[\s]*[=+\-@\t\r]/;

export function neutralizeFormula(value) {
  const str = String(value ?? '');
  if (!str) return '';
  if (FORMULA_PREFIX_RE.test(str)) {
    return "'" + str;
  }
  return str;
}

export function buildExportTable(record) {
  const safeNum = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const idNum = Number.isInteger(Number(record.id)) && Number(record.id) > 0 ? Number(record.id) : null;

  const headers = [
    'Analiz Adı',
    'Analiz ID',
    'Analiz Tarihi',
    'Dosya Adı',
    'Model',
    'Cihaz',
    'Hücre Sayısı',
    'Çıkarım Süresi (sn)',
    'Kaplama Oranı (%)',
    'Ortalama Hücre Alanı (px²)',
    'Genişlik (px)',
    'Yükseklik (px)',
    'Araştırmacı Notları',
  ];

  const row = [
    { type: 'str', value: record.analiz_adi || '' },
    idNum !== null ? { type: 'num', value: idNum } : { type: 'str', value: '' },
    { type: 'str', value: record.analiz_tarihi || '' },
    { type: 'str', value: record.dosya_adi || '' },
    { type: 'str', value: record.model || '' },
    { type: 'str', value: record.cihaz || '' },
    { type: 'num', value: safeNum(record.hucre_sayisi) },
    { type: 'num', value: safeNum(record.cikarim_suresi_sn) },
    { type: 'num', value: safeNum(record.kaplama_orani_yuzde) },
    { type: 'num', value: safeNum(record.ortalama_hucre_alani_px) },
    { type: 'num', value: safeNum(record.genislik) },
    { type: 'num', value: safeNum(record.yukseklik) },
    { type: 'str', value: record.arastirmaci_notlari || '' },
  ];

  return { headers, row };
}

function escapeCsvCell(raw, isNumber = false) {
  if (raw === null || raw === undefined || raw === '') return '';
  if (isNumber) {
    return String(raw);
  }
  const safe = neutralizeFormula(raw);
  if (/[;"\r\n]/.test(safe)) {
    return '"' + safe.replace(/"/g, '""') + '"';
  }
  return safe;
}

export function buildCsvBlob(record) {
  return buildMultiCsvBlob([record]);
}

export function buildMultiCsvBlob(records) {
  const list = Array.isArray(records) ? records : [];
  const { headers } = buildExportTable(list[0] || {});
  const lines = [headers.map(h => escapeCsvCell(h, false)).join(';')];
  for (const rec of list) {
    const { row } = buildExportTable(rec);
    lines.push(row.map(c => escapeCsvCell(c.value, c.type === 'num')).join(';'));
  }
  const content = '\uFEFF' + lines.join('\r\n') + '\r\n';
  return new Blob([content], { type: 'text/csv;charset=utf-8' });
}

// --- Gerçek OOXML .xlsx üretici (STORE ZIP + CRC32 + XML) ---

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function xmlEscape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function colLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildWorksheetXml(records) {
  const list = Array.isArray(records) ? records : [records];
  const { headers } = buildExportTable(list[0] || {});
  const headerCells = headers
    .map((h, i) => `<c r="${colLetter(i)}1" t="inlineStr" s="1"><is><t>${xmlEscape(h)}</t></is></c>`)
    .join('');

  const dataRowsXml = list
    .map((rec, rowIdx) => {
      const rNum = rowIdx + 2;
      const { row } = buildExportTable(rec);
      const cells = row
        .map((cell, i) => {
          const ref = `${colLetter(i)}${rNum}`;
          if (cell.type === 'num' && cell.value !== null && Number.isFinite(cell.value)) {
            return `<c r="${ref}" t="n"><v>${cell.value}</v></c>`;
          }
          const safeStr = neutralizeFormula(cell.value ?? '');
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(safeStr)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cells}</row>`;
    })
    .join('');

  const colsXml = headers
    .map((_, i) => {
      const width = i === 12 ? 36 : (i === 0 || i === 2 || i === 3 ? 24 : 18);
      return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`;
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols>${colsXml}</cols>` +
    '<sheetData>' +
    `<row r="1">${headerCells}</row>` +
    dataRowsXml +
    '</sheetData>' +
    '</worksheet>'
  );
}

function buildZip(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const dataBytes = enc.encode(entry.content);
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // local file header signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression: STORE
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // central directory signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const p of centralParts) centralSize += p.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export function buildXlsxBlob(record) {
  return buildMultiXlsxBlob([record]);
}

export function buildMultiXlsxBlob(records) {
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="Hucre_Analizi" sheetId="1" r:id="rId1"/></sheets>' +
    '</workbook>';

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF0F2145"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  const sheet1 = buildWorksheetXml(records);

  return buildZip([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'xl/workbook.xml', content: workbook },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
    { name: 'xl/styles.xml', content: styles },
    { name: 'xl/worksheets/sheet1.xml', content: sheet1 },
  ]);
}

export function buildTableCsvBlob(headers, rows) {
  const safeHeaders = Array.isArray(headers) ? headers : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const lines = [safeHeaders.map(h => escapeCsvCell(h, false)).join(';')];
  for (const row of safeRows) {
    lines.push(
      row
        .map(cell => {
          if (cell && typeof cell === 'object' && 'type' in cell) {
            return escapeCsvCell(cell.value, cell.type === 'num');
          }
          return escapeCsvCell(cell, typeof cell === 'number' && Number.isFinite(cell));
        })
        .join(';')
    );
  }
  const content = '\uFEFF' + lines.join('\r\n') + '\r\n';
  return new Blob([content], { type: 'text/csv;charset=utf-8' });
}

export function buildTableXlsxBlob(sheetName, headers, rows, colWidths = []) {
  const safeName = String(sheetName || 'Sonuclar').replace(/[\[\]:*?/\\]/g, '_').slice(0, 31) || 'Sonuclar';
  const safeHeaders = Array.isArray(headers) ? headers : [];
  const safeRows = Array.isArray(rows) ? rows : [];

  const headerCells = safeHeaders
    .map((h, i) => `<c r="${colLetter(i)}1" t="inlineStr" s="1"><is><t>${xmlEscape(h)}</t></is></c>`)
    .join('');

  const dataRowsXml = safeRows
    .map((row, rowIdx) => {
      const rNum = rowIdx + 2;
      const cells = row
        .map((cell, i) => {
          const ref = `${colLetter(i)}${rNum}`;
          const isTyped = cell && typeof cell === 'object' && 'type' in cell;
          const val = isTyped ? cell.value : cell;
          const isNum = isTyped ? cell.type === 'num' : (typeof val === 'number' && Number.isFinite(val));
          if (isNum && val !== null && val !== undefined && Number.isFinite(Number(val))) {
            return `<c r="${ref}" t="n"><v>${Number(val)}</v></c>`;
          }
          const safeStr = neutralizeFormula(val ?? '');
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(safeStr)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cells}</row>`;
    })
    .join('');

  const colsXml = safeHeaders
    .map((_, i) => {
      const width = Number(colWidths[i]) || 20;
      return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`;
    })
    .join('');

  const sheet1 =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols>${colsXml}</cols>` +
    '<sheetData>' +
    `<row r="1">${headerCells}</row>` +
    dataRowsXml +
    '</sheetData>' +
    '</worksheet>';

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${xmlEscape(safeName)}" sheetId="1" r:id="rId1"/></sheets>` +
    '</workbook>';

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF0F2145"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  return buildZip([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'xl/workbook.xml', content: workbook },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
    { name: 'xl/styles.xml', content: styles },
    { name: 'xl/worksheets/sheet1.xml', content: sheet1 },
  ]);
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
