import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('document storage transaction and versioning', async ({ page }) => {
    const available = await page.evaluate(`Boolean(window.LocalChatAI.documents?.saveDocument && window.LocalChatAI.docIndex?.searchIndex)`);
    assert.equal(available, true, 'document storage and index modules must be loaded');

    const fixture = { id: 'doc-storage-test', chatId: 'doc-chat', projectId: 'doc-project', name: 'notes.md' };
    const save = async (versionHash, text, extra = {}) => page.evaluate(`(async () => {
      const result = await window.LocalChatAI.documents.saveDocument(${JSON.stringify({ ...fixture, versionHash, text, ...extra })});
      return { warning: result.warning ?? null };
    })()`);
    const snapshot = async () => page.evaluate(`(async () => {
      const id = 'doc-storage-test';
      return {
        doc: await idbGetDoc(id),
        sections: await idbRowsByDocId(DOCSECTION_STORE, id),
        index: await idbDocIndex(id),
        links: await idbRowsByDocId(DOCLINK_STORE, id)
      };
    })()`);
    assert.equal((await save('v1', '# Alpha\n\nУникальный маяк альбатрос. [link](other.md)')).warning, null);
    const first = await snapshot();
    assert.equal(first.doc.versionHash, 'v1');
    assert.ok(first.sections.length && first.index.length && first.links.length, 'all document stores must be populated');
    assert.ok([...first.sections, ...first.index, ...first.links].every(row => row.versionHash === 'v1'));

    const failed = await page.evaluate(`(async () => {
      const original = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === DOCINDEX_STORE) throw new DOMException('Simulated quota failure', 'QuotaExceededError');
        return original.apply(this, args);
      };
      try {
        const result = await window.LocalChatAI.documents.saveDocument(${JSON.stringify({ ...fixture, versionHash: 'v2', text: '# Beta\n\nНовый термин пеликан.' })});
        return { reported: Boolean(result?.warning) };
      } catch (error) {
        return { reported: true, errorName: error.name };
      } finally {
        IDBObjectStore.prototype.put = original;
      }
    })()`);
    assert.equal(failed.reported, true, 'quota failure must be reported');
    assert.equal(failed.errorName, 'QuotaExceededError', 'preserve the original storage error');
    assert.deepEqual(await snapshot(), first, 'failed replacement must roll back all stores');

    assert.equal((await save('v2', '# Beta\n\nНовый термин пеликан.')).warning, null);
    const second = await snapshot();
    assert.equal(second.doc.versionHash, 'v2');
    assert.ok(second.sections.length && second.index.length);
    assert.equal(second.links.length, 0, 'replacement must remove old links');
    assert.ok([...second.sections, ...second.index].every(row => row.versionHash === 'v2'), 'old versions must be removed');
    const hits = await page.evaluate(`(async () => {
      const rows = await idbDocIndex('doc-storage-test');
      return window.LocalChatAI.docIndex.searchIndex(rows[0], 'пеликан', { limit: 5 });
    })()`);
    assert.ok(Array.isArray(hits) && hits.length > 0, 'persisted index must support search');
    assert.equal(hits[0].sectionId, second.sections[0].id);
    assert.ok(hits[0].score > 0);

    const pdf = await save('pdf-v1', '', { id: 'doc-pdf-test', name: 'unreadable.pdf' });
    assert.ok(pdf.warning, 'a PDF without an input file must not become a document');
    assert.equal(await page.evaluate(`(async () => (await idbGetDoc('doc-pdf-test')) == null && (await idbDocIndex('doc-pdf-test')).length === 0)()`), true);

    const cancelledWrite = await page.evaluate(`(async () => {
      const controller = new AbortController();
      const original = IDBObjectStore.prototype.put;
      let cancelledId, errorName;
      IDBObjectStore.prototype.put = function (record) {
        const request = original.call(this, record);
        if (this.name === DOCINDEX_STORE) { cancelledId = record.docId; controller.abort(); }
        return request;
      };
      try {
        await window.LocalChatAI.documents.importFile(new File(['Текст для отмены. [ссылка](notes.md)'], 'cancelled.md'), {
          chatId: getCurrentChat().id, projectId: getCurrentChat().projectId, signal: controller.signal,
        });
      } catch (error) {
        errorName = error.name;
      } finally {
        IDBObjectStore.prototype.put = original;
      }
      return { errorName, attempted: Boolean(cancelledId), remaining: await idbGetDoc(cancelledId) != null ||
        (await idbDocSections(cancelledId)).length > 0 || (await idbDocIndex(cancelledId)).length > 0 ||
        (await idbDocLinks(cancelledId)).length > 0 };
    })()`);
    assert.deepEqual(cancelledWrite, { errorName: 'AbortError', attempted: true, remaining: false });

    const invalidImports = await page.evaluate(`(async () => {
      const outcomes = [];
      const valid = JSON.parse(JSON.stringify(await buildBackupPayloadWithDocuments()));
      const wrongVersion = JSON.parse(JSON.stringify(valid.documents));
      wrongVersion.docSections[0].versionHash = 'wrong-version';
      const missingSections = JSON.parse(JSON.stringify(valid.documents));
      missingSections.docSections = [];
      const wrongLink = JSON.parse(JSON.stringify(valid.documents));
      wrongLink.docLinks = [{ id: 'invalid-link', docId: 'doc-storage-test', versionHash: 'v2', sectionId: 'another-doc#s1', href: 'other.md' }];
      const missingOrdinal = JSON.parse(JSON.stringify(valid.documents));
      missingOrdinal.docSections[0].index = 2;
      for (const documents of [
        { exported: true },
        { exported: true, docs: [], docSections: [], docIndex: [], docLinks: null },
        wrongVersion,
        missingSections,
        wrongLink,
        missingOrdinal
      ]) {
        try {
          await replaceWorkspaceAtomically({ ...buildBackupPayload(), documents });
          outcomes.push(false);
        } catch {
          outcomes.push(true);
        }
      }
      return outcomes;
    })()`);
    assert.deepEqual(invalidImports, [true, true, true, true, true, true], 'incomplete or inconsistent document exports must be rejected');
    assert.deepEqual(await snapshot(), second, 'invalid imports must not change stored documents');

    const backups = await page.evaluate(`(async () => {
      const automatic = buildBackupPayload();
      const explicit = JSON.parse(JSON.stringify(await exportWorkspace()));
      return { automatic, explicit };
    })()`);
    assert.equal(backups.automatic.documents.exported, false);
    assert.equal(backups.explicit.documents.exported, true);
    assert.ok(backups.explicit.documents.docIndex.some(row => row.docId === fixture.id && row.versionHash === 'v2'));
    const restoreChecks = await page.evaluate(`(async () => {
      const backup = JSON.parse(JSON.stringify(await buildBackupPayloadWithDocuments()));
      const before = JSON.stringify([await idbGetDoc('doc-storage-test'), await idbAll(CHAT_STORE), await idbAll(META_STORE)]);
      let errorName = null;
      try {
        await replaceWorkspaceAtomically({ ...backup, agents: [{}] });
      } catch (error) {
        errorName = error.name;
      }
      // A subsequent read waits for any earlier readwrite transaction to finish.
      const after = JSON.stringify([await idbGetDoc('doc-storage-test'), await idbAll(CHAT_STORE), await idbAll(META_STORE)]);
      const rollback = after === before;
      await replaceWorkspaceAtomically(backup);
      const damaged = JSON.parse(JSON.stringify(backup));
      damaged.documents.docIndex = damaged.documents.docIndex.map(row => ({
        id: row.id, docId: row.docId, versionHash: row.versionHash, formatVersion: 1
      }));
      await replaceWorkspaceAtomically(damaged);
      const restored = await idbDocIndex('doc-storage-test');
      let searchRestored = false;
      try {
        const matches = window.LocalChatAI.docIndex.searchIndex(restored[0], 'пеликан', { limit: 5 });
        searchRestored = matches.some(hit => hit.score > 0);
      } catch {}
      await replaceWorkspaceAtomically(backup);
      return { errorName, rollback, searchRestored };
    })()`);
    assert.deepEqual(restoreChecks, { errorName: 'DataError', rollback: true, searchRestored: true },
      'failed restore must roll back and corrupt derived indexes must be rebuilt');
    await page.evaluate(`(async () => {
      const backup = JSON.parse(JSON.stringify(await buildBackupPayloadWithDocuments()));
      await idbDeleteDocumentCascade('doc-storage-test');
      await replaceWorkspaceAtomically(backup);
    })()`);
    assert.deepEqual(await snapshot(), second, 'explicit JSON export and restore must preserve document stores');
    return ['atomic rollback', 'version replacement', 'persisted search', 'PDF warning', 'explicit backup restore'];
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await runSuite();
