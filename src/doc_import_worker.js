'use strict';

importScripts('./retrieval.js', './doc_sections.js', './doc_index.js');

function report(phase, completed, total, unit) {
  postMessage({ progress: { phase, completed, total, unit } });
}

function sectionizePdf(input) {
  const sections = [];
  const total = input.pages.length;
  report('sectioning', 0, total, 'pages');
  for (const [offset, page] of input.pages.entries()) {
    const heading = `Страница ${page.pageNumber}`;
    const extracted = self.LocalChatAI.docSections.sectionizeDocument({ ...input, pages: undefined, kind: 'text', text: page.text });
    for (const part of extracted.sections) {
      const index = sections.length + 1;
      sections.push({ ...part, id: `${input.id}#s${index}`, index, pageNumber: page.pageNumber, headingPath: heading, headingText: heading, headingLevel: 1 });
    }
    if ((offset + 1) % 16 === 0 || offset + 1 === total) report('sectioning', offset + 1, total, 'pages');
  }
  const warning = sections.length ? null : {
    code: 'pdf-no-text', message: 'В PDF нет извлекаемого текста. Если это скан, добавьте версию с текстовым слоем.',
  };
  return { kind: 'pdf', sectionVersion: self.LocalChatAI.docSections.SECTION_VERSION, sections, links: [], warning };
}

async function sectionizeConfluence(input) {
  importScripts('./doc_confluence.js');
  const { docSections, docConfluence } = self.LocalChatAI;
  const { pages, candidateCount } = await docConfluence.extractPages(input.archive,
    (completed, total) => report('extracting', completed, total, 'pages'));
  const sections = [];
  let pageCount = 0;
  report('sectioning', 0, pages.length, 'pages');
  for (const [offset, page] of pages.entries()) {
    const { sections: parts } = docSections.sectionizeDocument({ ...input, kind: 'html', text: page.html });
    if (parts.length) pageCount++;
    for (const part of parts) {
      const index = sections.length + 1;
      sections.push({
        ...part, id: `${input.id}#s${index}`, index, sourcePath: page.path,
        headingPath: part.headingPath ? `${page.title} › ${part.headingPath}` : page.title,
        headingText: part.headingText || page.title,
        headingLevel: part.headingLevel + 1,
      });
    }
    if ((offset + 1) % 16 === 0 || offset + 1 === pages.length) report('sectioning', offset + 1, pages.length, 'pages');
  }
  if (!sections.length) throw new Error('В страницах HTML-экспорта Confluence нет извлекаемого текста.');
  return {
    kind: 'confluence', sectionVersion: docSections.SECTION_VERSION, sections, links: [], warning: null,
    pageCount, emptyPageCount: candidateCount - pageCount,
  };
}

self.onmessage = async ({ data: input }) => {
  try {
    let result;
    if (input.kind === 'confluence') {
      result = await sectionizeConfluence(input);
    } else {
      report('sectioning');
      result = input.kind === 'pdf' ? sectionizePdf(input) : self.LocalChatAI.docSections.sectionizeDocument(input);
    }
    if (!result.warning) {
      const { sections } = result;
      report('indexing', 0, sections.length, 'sections');
      result.index = self.LocalChatAI.docIndex.buildIndex({ docId: input.id, versionHash: input.versionHash, sections }, {
        onProgress: (completed, total) => report('indexing', completed, total, 'sections'),
      });
    }
    postMessage({ result });
  } catch (error) {
    postMessage({ error: String(error?.message || error) });
  }
};
