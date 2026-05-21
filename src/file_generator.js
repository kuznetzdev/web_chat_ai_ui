import { createZip } from './zip_writer.js';

// === ФИЧА A: ВСТРОЕННАЯ ГЕНЕРАЦИЯ OFFICE-ФАЙЛОВ БЕЗ npm-ПАКЕТОВ ===
const DEFAULT_TITLE = 'Document';
const MAX_TITLE_LENGTH = 180;
const MAX_HEADING_LENGTH = 180;
const MAX_CELL_LENGTH = 8000;
const MAX_TEXT_LENGTH = 12000;
const MAX_TOTAL_TEXT_LENGTH = 480 * 1024;
const MAX_DOCX_SECTIONS = 500;
const MAX_XLSX_SHEETS = 12;
const MAX_XLSX_COLUMNS = 60;
const MAX_XLSX_ROWS = 2000;
const MAX_XLSX_CELLS = 60000;
const MAX_PPTX_SLIDES = 80;
const MAX_PPTX_BULLETS = 12;

function assertPlainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a JSON object`);
  }
}

function normalizeText(value, {
  label,
  fallback = '',
  maxLength = MAX_TEXT_LENGTH,
  required = false,
} = {}) {
  if (value === undefined || value === null) {
    if (required) throw new TypeError(`${label} is required`);
    return fallback;
  }
  if (typeof value === 'object') {
    throw new TypeError(`${label} must be text`);
  }
  const text = String(value).replace(/\u0000/g, '').trim();
  if (required && !text) throw new TypeError(`${label} must not be empty`);
  return text.slice(0, maxLength);
}

function normalizeTextList(values, { label, limit, maxLength = MAX_TEXT_LENGTH }) {
  if (!Array.isArray(values)) return [];
  if (values.length > limit) throw new RangeError(`${label} must not exceed ${limit} items`);
  return values.map((value, index) => normalizeText(value, {
    label: `${label}[${index}]`,
    maxLength,
  })).filter(Boolean);
}

function assertTotalTextLimit(parts) {
  const totalLength = parts.reduce((sum, item) => sum + String(item ?? '').length, 0);
  if (totalLength > MAX_TOTAL_TEXT_LENGTH) {
    throw new RangeError(`Generated file content is too large: ${totalLength} characters`);
  }
}

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function normalizeDocxData(data) {
  assertPlainObject(data, 'docx data');
  const title = normalizeText(data.title, {
    label: 'docx title',
    fallback: DEFAULT_TITLE,
    maxLength: MAX_TITLE_LENGTH,
  }) || DEFAULT_TITLE;
  const rawSections = Array.isArray(data.sections) ? data.sections : [];
  if (rawSections.length > MAX_DOCX_SECTIONS) {
    throw new RangeError(`docx sections must not exceed ${MAX_DOCX_SECTIONS} items`);
  }

  const sections = rawSections.map((section, index) => {
    assertPlainObject(section, `docx sections[${index}]`);
    return {
      heading: normalizeText(section.heading, {
        label: `docx sections[${index}].heading`,
        fallback: `Section ${index + 1}`,
        maxLength: MAX_HEADING_LENGTH,
      }) || `Section ${index + 1}`,
      content: normalizeText(section.content, {
        label: `docx sections[${index}].content`,
        maxLength: MAX_TEXT_LENGTH,
      }),
    };
  });

  if (sections.length === 0) {
    sections.push({ heading: 'Content', content: '' });
  }

  assertTotalTextLimit([title, ...sections.flatMap((section) => [section.heading, section.content])]);
  return { title, sections };
}

function normalizeWorksheetName(value, index, usedSheetNames) {
  const rawName = normalizeText(value, {
    label: `xlsx sheets[${index}].name`,
    fallback: `Sheet${index + 1}`,
    maxLength: 31,
  }) || `Sheet${index + 1}`;

  const baseName = rawName.replace(/[\\/?*:[\]]/g, ' ').trim().slice(0, 31) || `Sheet${index + 1}`;
  let candidate = baseName;
  let counter = 2;
  while (usedSheetNames.has(candidate.toLocaleLowerCase('en-US'))) {
    const suffix = ` (${counter})`;
    candidate = `${baseName.slice(0, 31 - suffix.length)}${suffix}`;
    counter += 1;
  }
  usedSheetNames.add(candidate.toLocaleLowerCase('en-US'));
  return candidate;
}

function normalizeCellValue(value, label) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return normalizeText(value, { label, maxLength: MAX_CELL_LENGTH });
}

function normalizeXlsxData(data) {
  assertPlainObject(data, 'xlsx data');
  const rawSheets = Array.isArray(data.sheets) ? data.sheets : [];
  if (rawSheets.length > MAX_XLSX_SHEETS) {
    throw new RangeError(`xlsx sheets must not exceed ${MAX_XLSX_SHEETS}`);
  }

  let totalCells = 0;
  const usedSheetNames = new Set();
  const sheets = rawSheets.map((sheet, sheetIndex) => {
    assertPlainObject(sheet, `xlsx sheets[${sheetIndex}]`);
    const name = normalizeWorksheetName(sheet.name, sheetIndex, usedSheetNames);
    if (Array.isArray(sheet.headers) && sheet.headers.length > MAX_XLSX_COLUMNS) {
      throw new RangeError(`xlsx sheets[${sheetIndex}].headers must not exceed ${MAX_XLSX_COLUMNS} columns`);
    }
    if (Array.isArray(sheet.rows) && sheet.rows.length > MAX_XLSX_ROWS) {
      throw new RangeError(`xlsx sheets[${sheetIndex}].rows must not exceed ${MAX_XLSX_ROWS} rows`);
    }

    const headers = normalizeTextList(sheet.headers, {
      label: `xlsx sheets[${sheetIndex}].headers`,
      limit: MAX_XLSX_COLUMNS,
      maxLength: 120,
    });
    totalCells += headers.length;
    const rows = Array.isArray(sheet.rows) ? sheet.rows.map((row, rowIndex) => {
      if (!Array.isArray(row)) {
        throw new TypeError(`xlsx sheets[${sheetIndex}].rows[${rowIndex}] must be an array`);
      }
      if (row.length > MAX_XLSX_COLUMNS) {
        throw new RangeError(`xlsx sheets[${sheetIndex}].rows[${rowIndex}] must not exceed ${MAX_XLSX_COLUMNS} columns`);
      }
      totalCells += row.length;
      if (totalCells > MAX_XLSX_CELLS) {
        throw new RangeError(`xlsx workbook must not exceed ${MAX_XLSX_CELLS} cells`);
      }
      return row.map((cell, columnIndex) => normalizeCellValue(
        cell,
        `xlsx sheets[${sheetIndex}].rows[${rowIndex}][${columnIndex}]`,
      ));
    }) : [];
    return { name, headers, rows };
  });

  if (sheets.length === 0) {
    sheets.push({ name: normalizeWorksheetName(undefined, 0, usedSheetNames), headers: [], rows: [] });
  }

  assertTotalTextLimit(sheets.flatMap((sheet) => [
    sheet.name,
    ...sheet.headers,
    ...sheet.rows.flatMap((row) => row.map((cell) => String(cell ?? ''))),
  ]));
  return { sheets };
}

function normalizePptxData(data) {
  assertPlainObject(data, 'pptx data');
  const rawSlides = Array.isArray(data.slides) ? data.slides : [];
  if (rawSlides.length > MAX_PPTX_SLIDES) {
    throw new RangeError(`pptx slides must not exceed ${MAX_PPTX_SLIDES} items`);
  }

  const slides = rawSlides.map((slide, index) => {
    assertPlainObject(slide, `pptx slides[${index}]`);
    return {
      title: normalizeText(slide.title, {
        label: `pptx slides[${index}].title`,
        fallback: `Slide ${index + 1}`,
        maxLength: MAX_TITLE_LENGTH,
      }) || `Slide ${index + 1}`,
      bullets: normalizeTextList(slide.bullets, {
        label: `pptx slides[${index}].bullets`,
        limit: MAX_PPTX_BULLETS,
        maxLength: 500,
      }),
      notes: normalizeText(slide.notes, {
        label: `pptx slides[${index}].notes`,
        maxLength: 2000,
      }),
    };
  });

  if (slides.length === 0) {
    slides.push({ title: 'Presentation', bullets: [], notes: '' });
  }

  assertTotalTextLimit(slides.flatMap((slide) => [slide.title, ...slide.bullets, slide.notes]));
  return { slides };
}

function paragraphXml(text, style = '') {
  const styleXml = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  return `<w:p>${styleXml}<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

export async function generateDocx(data) {
  const { title, sections } = normalizeDocxData(data);
  const body = [
    paragraphXml(title, 'Title'),
    ...sections.flatMap((section) => [
      paragraphXml(section.heading, 'Heading1'),
      ...String(section.content || '').split(/\n{2,}/).map((part) => paragraphXml(part.trim())).filter(Boolean),
    ]),
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>',
  ].join('');

  return createZip([
    { path: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { path: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>` },
  ]);
}

function columnName(index) {
  let value = '';
  let current = index + 1;
  while (current > 0) {
    const mod = (current - 1) % 26;
    value = String.fromCharCode(65 + mod) + value;
    current = Math.floor((current - mod) / 26);
  }
  return value;
}

function cellXml(value, rowIndex, columnIndex) {
  const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"><v>${value}</v></c>`;
  }
  if (typeof value === 'boolean') {
    return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function worksheetXml(sheet) {
  const rows = [];
  if (sheet.headers.length) rows.push(sheet.headers);
  rows.push(...sheet.rows);
  const rowXml = rows.map((row, rowIndex) => (
    `<row r="${rowIndex + 1}">${row.map((cell, columnIndex) => cellXml(cell, rowIndex, columnIndex)).join('')}</row>`
  )).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;
}

export async function generateXlsx(data) {
  const { sheets } = normalizeXlsxData(data);
  const overrides = sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  const workbookSheets = sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('');
  const workbookRels = sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('');
  return createZip([
    { path: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides}</Types>` },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { path: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheets}</sheets></workbook>` },
    { path: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${workbookRels}</Relationships>` },
    ...sheets.map((sheet, index) => ({ path: `xl/worksheets/sheet${index + 1}.xml`, data: worksheetXml(sheet) })),
  ]);
}

function slideTextShape(id, name, x, y, cx, cy, text, size, bold = false) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="ru-RU" sz="${size}"${bold ? ' b="1"' : ''}/><a:t>${escapeXml(text)}</a:t></a:r></a:p></p:txBody></p:sp>`;
}

function slideXml(slide, index) {
  const bulletText = slide.bullets.length ? slide.bullets.map((item) => `• ${item}`).join('\n') : slide.notes;
  const shapes = [
    slideTextShape(2, 'Title', 548640, 320040, 11582400, 731520, slide.title, 2800, true),
    slideTextShape(3, 'Content', 777240, 1234440, 11125200, 4800600, bulletText || ' ', 1800, false),
  ].join('');
  return `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld name="Slide ${index + 1}"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

export async function generatePptx(data) {
  const { slides } = normalizePptxData(data);
  const slideOverrides = slides.map((_, index) => `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('');
  const slideIds = slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`).join('');
  const presentationRels = [
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    ...slides.map((_, index) => `<Relationship Id="rId${index + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${index + 1}.xml"/>`),
  ].join('');
  const slideLayoutRel = '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>';
  return createZip([
    { path: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>${slideOverrides}</Types>` },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>' },
    { path: 'ppt/presentation.xml', data: `<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="wide"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>` },
    { path: 'ppt/_rels/presentation.xml.rels', data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presentationRels}</Relationships>` },
    { path: 'ppt/slideMasters/slideMaster1.xml', data: '<?xml version="1.0" encoding="UTF-8"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>' },
    { path: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideLayoutRel}</Relationships>` },
    { path: 'ppt/slideLayouts/slideLayout1.xml', data: '<?xml version="1.0" encoding="UTF-8"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld></p:sldLayout>' },
    ...slides.flatMap((slide, index) => [
      { path: `ppt/slides/slide${index + 1}.xml`, data: slideXml(slide, index) },
      { path: `ppt/slides/_rels/slide${index + 1}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideLayoutRel}</Relationships>` },
    ]),
  ]);
}
