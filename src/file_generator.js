import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import ExcelJS from 'exceljs';
import PptxGenJS from 'pptxgenjs';

// === ФИЧА A: СЕРВЕРНАЯ ГЕНЕРАЦИЯ ФАЙЛОВ И ZIP ===
const DEFAULT_TITLE = 'Документ';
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
    if (required) {
      throw new TypeError(`${label} is required`);
    }
    return fallback;
  }

  if (typeof value === 'object') {
    throw new TypeError(`${label} must be text`);
  }

  const text = String(value).replace(/\u0000/g, '').trim();
  if (required && !text) {
    throw new TypeError(`${label} must not be empty`);
  }

  return text.slice(0, maxLength);
}

function normalizeTextList(values, { label, limit, maxLength = MAX_TEXT_LENGTH }) {
  if (!Array.isArray(values)) {
    return [];
  }

  if (values.length > limit) {
    throw new RangeError(`${label} must not exceed ${limit} items`);
  }

  return values.map((value, index) => normalizeText(value, {
    label: `${label}[${index}]`,
    maxLength,
  })).filter(Boolean);
}

function assertTotalTextLimit(parts) {
  const totalLength = parts.reduce((sum, item) => sum + item.length, 0);
  if (totalLength > MAX_TOTAL_TEXT_LENGTH) {
    throw new RangeError(`Generated file content is too large: ${totalLength} characters`);
  }
}

function toNodeBuffer(value, label) {
  if (Buffer.isBuffer(value)) {
    return value;
  }

  if (value instanceof ArrayBuffer) {
    return Buffer.from(value);
  }

  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }

  throw new TypeError(`${label} did not return binary data`);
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
        fallback: `Раздел ${index + 1}`,
        maxLength: MAX_HEADING_LENGTH,
      }) || `Раздел ${index + 1}`,
      content: normalizeText(section.content, {
        label: `docx sections[${index}].content`,
        maxLength: MAX_TEXT_LENGTH,
      }),
    };
  });

  if (sections.length === 0) {
    sections.push({ heading: 'Содержание', content: '' });
  }

  assertTotalTextLimit([title, ...sections.flatMap((section) => [section.heading, section.content])]);
  return { title, sections };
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

function normalizeWorksheetName(value, index, usedSheetNames) {
  const rawName = normalizeText(value, {
    label: `xlsx sheets[${index}].name`,
    fallback: `Лист${index + 1}`,
    maxLength: 31,
  }) || `Лист${index + 1}`;

  const baseName = rawName.replace(/[\\/?*:[\]]/g, ' ').trim().slice(0, 31) || `Лист${index + 1}`;
  let candidate = baseName;
  let counter = 2;
  while (usedSheetNames.has(candidate.toLocaleLowerCase('ru-RU'))) {
    const suffix = ` (${counter})`;
    candidate = `${baseName.slice(0, 31 - suffix.length)}${suffix}`;
    counter += 1;
  }

  usedSheetNames.add(candidate.toLocaleLowerCase('ru-RU'));
  return candidate;
}

function normalizeCellValue(value, label) {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) {
    return value;
  }

  return normalizeText(value, { label, maxLength: MAX_CELL_LENGTH });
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
        fallback: `Слайд ${index + 1}`,
        maxLength: MAX_TITLE_LENGTH,
      }) || `Слайд ${index + 1}`,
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
    slides.push({ title: 'Презентация', bullets: [], notes: '' });
  }

  assertTotalTextLimit(slides.flatMap((slide) => [slide.title, ...slide.bullets, slide.notes]));
  return { slides };
}

export async function generateDocx(data) {
  const { title, sections } = normalizeDocxData(data);
  const children = [
    new Paragraph({
      text: title,
      heading: HeadingLevel.TITLE,
    }),
  ];

  for (const section of sections) {
    children.push(new Paragraph({
      text: section.heading,
      heading: HeadingLevel.HEADING_1,
    }));

    const paragraphs = section.content.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
    if (paragraphs.length === 0) {
      children.push(new Paragraph(''));
      continue;
    }

    for (const paragraph of paragraphs) {
      children.push(new Paragraph({
        children: [new TextRun(paragraph)],
      }));
    }
  }

  const document = new Document({
    creator: 'Web Chat AI UI',
    title,
    sections: [{ children }],
  });

  return Packer.toBuffer(document);
}

export async function generateXlsx(data) {
  const { sheets } = normalizeXlsxData(data);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Web Chat AI UI';
  workbook.created = new Date();
  workbook.modified = new Date();

  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(sheet.name);
    if (sheet.headers.length > 0) {
      worksheet.addRow(sheet.headers);
      worksheet.getRow(1).font = { bold: true };
      worksheet.views = [{ state: 'frozen', ySplit: 1 }];
    }

    for (const row of sheet.rows) {
      worksheet.addRow(row);
    }

    for (const column of worksheet.columns ?? []) {
      let maxLength = 10;
      column.eachCell({ includeEmpty: true }, (cell) => {
        maxLength = Math.max(maxLength, String(cell.value ?? '').length);
      });
      column.width = Math.min(Math.max(maxLength + 2, 10), 48);
    }
  }

  return toNodeBuffer(await workbook.xlsx.writeBuffer(), 'xlsx writer');
}

export async function generatePptx(data) {
  const { slides } = normalizePptxData(data);
  const presentation = new PptxGenJS();
  presentation.author = 'Web Chat AI UI';
  presentation.company = 'Web Chat AI UI';
  presentation.subject = 'Generated presentation';
  presentation.title = slides[0]?.title ?? 'Презентация';
  presentation.layout = 'LAYOUT_WIDE';
  presentation.theme = {
    headFontFace: 'Aptos Display',
    bodyFontFace: 'Aptos',
    lang: 'ru-RU',
  };

  for (const item of slides) {
    const slide = presentation.addSlide();
    slide.background = { color: 'FFFFFF' };
    slide.addText(item.title, {
      x: 0.6,
      y: 0.35,
      w: 12.1,
      h: 0.65,
      fontFace: 'Aptos Display',
      fontSize: 26,
      bold: true,
      color: '1F2937',
      margin: 0.03,
      breakLine: false,
    });

    const bulletRuns = item.bullets.length > 0
      ? item.bullets.map((bullet) => ({
        text: bullet,
        options: { bullet: { indent: 18 }, hanging: 4, breakLine: true },
      }))
      : [{ text: item.notes || ' ', options: { breakLine: true } }];

    slide.addText(bulletRuns, {
      x: 0.85,
      y: 1.25,
      w: 11.6,
      h: 5.4,
      fontFace: 'Aptos',
      fontSize: 16,
      color: '374151',
      fit: 'shrink',
      valign: 'top',
      breakLine: false,
      margin: 0.06,
    });

    if (item.notes) {
      slide.addNotes(item.notes);
    }
  }

  return toNodeBuffer(await presentation.write({ outputType: 'nodebuffer' }), 'pptx writer');
}
