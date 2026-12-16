'use strict';

const documentReadingUi = (() => {
  let controls;
  let listedScope = '';
  let generation = 0;
  const pending = new Map();
  const phaseLabels = {
    reading: 'Читаем файл',
    extracting: 'Извлекаем текст',
    sectioning: 'Разбиваем текст на разделы',
    indexing: 'Строим индекс',
    saving: 'Сохраняем документ',
  };
  const phaseUnits = { reading: 'bytes', extracting: 'pages', sectioning: 'sections', indexing: 'sections' };
  const counterLabels = { bytes: 'Байты', pages: 'Страницы', sections: 'Разделы' };
  const formatCount = new Intl.NumberFormat('ru');
  const storageUnavailable = 'Локальное хранилище недоступно.';

  function scopeFor(chat) {
    return { chatId: chat.id, projectId: chat.projectId || '' };
  }

  function scopeKey(chat) {
    return chat ? JSON.stringify(scopeFor(chat)) : '';
  }

  function isCurrent(chat, scope) {
    return getCurrentChat() === chat && scopeKey(chat) === scope;
  }

  function canChange(chat) {
    return Boolean(chat && state.storage.enabled && !state.storage.loading && !state.storage.workspaceRestoreInProgress &&
      !isBusy(chat.id) && !pending.has(chat.id));
  }

  function showError(message, error) {
    const detail = error?.message;
    controls.status.textContent = detail ? `${message} ${detail}` : message;
    toast(controls.status.textContent, 'error', 5500);
  }

  async function mutate(chat, action, operation) {
    if (!canChange(chat)) return;
    operation.chat = chat;
    pending.set(chat.id, operation);
    render();
    let message, failure;
    try {
      message = await action(operation);
    } catch (error) {
      if (operation.controller?.signal.aborted && error?.name === 'AbortError') message = 'Обработка отменена.';
      else failure = { error };
    } finally {
      pending.delete(chat.id);
      if (getCurrentChat() === chat) listedScope = '';
      render();
    }
    if (getCurrentChat() !== chat) return;
    if (failure) showError(operation.errorMessage, failure.error);
    else controls.status.textContent = message;
  }

  function renderProgress(operation) {
    const importing = Boolean(operation?.controller);
    const cancelling = importing && operation.controller.signal.aborted;
    controls.progress.hidden = !importing || cancelling;
    controls.counter.hidden = controls.progress.hidden;
    controls.cancel.hidden = !importing;
    controls.cancel.disabled = cancelling;
    if (!operation) return;

    const { completed, total, unit, phase } = operation.progress || {};
    const label = importing ? `${phaseLabels[phase]} «${operation.fileName}»…` : operation.message;
    const status = cancelling ? 'Отменяем обработку…' : label;
    if (controls.status.textContent !== status) controls.status.textContent = status;
    const counterLabel = counterLabels[unit || phaseUnits[phase]];
    if (!cancelling && importing && counterLabel && Number.isFinite(completed) && Number.isFinite(total) && total > 0) {
      controls.progress.max = total;
      controls.progress.value = completed;
      const counter = `${counterLabel} · ${formatCount.format(completed)} из ${formatCount.format(total)}`;
      controls.progress.setAttribute('aria-valuetext', counter);
      controls.counter.textContent = counter;
    } else {
      controls.progress.removeAttribute('value');
      controls.progress.removeAttribute('aria-valuetext');
      controls.counter.textContent = '';
      controls.counter.hidden = true;
    }
  }

  async function renderList(chat, scope) {
    const current = ++generation;
    try {
      const documents = await window.LocalChatAI.documents.listChatDocuments(scopeFor(chat));
      if (current !== generation || scope !== listedScope) return;
      const items = documents.map(documentRecord => {
        const row = document.createElement('li');
        const info = document.createElement('div');
        const name = document.createElement('span');
        name.textContent = documentRecord.name + (documentRecord.chatId ? '' : ' · проект');
        info.append(name);
        if (documentRecord.pageCount > 0) {
          const details = document.createElement('small');
          const confluence = documentRecord.kind === 'confluence';
          details.textContent = `${confluence ? 'Страниц в индексе' : 'Страниц'}: ${formatCount.format(documentRecord.pageCount)}`;
          if (documentRecord.emptyPageCount > 0) {
            details.textContent += ` · ${confluence ? 'пропущено HTML' : 'без текста'}: ${formatCount.format(documentRecord.emptyPageCount)}`;
          }
          info.append(details);
        }
        row.append(info);
        if (documentRecord.chatId === chat.id) {
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'btn btn-ghost btn-sm';
          remove.textContent = 'Удалить';
          remove.setAttribute('aria-label', `Удалить документ ${documentRecord.name}`);
          remove.disabled = !canChange(chat);
          remove.addEventListener('click', async () => {
            if (!isCurrent(chat, scope)) return;
            const restoreFocus = document.activeElement === remove;
            await mutate(chat, async () => {
              await idbDeleteDocumentCascade(documentRecord.id, { chatId: chat.id });
              return 'Документ удален.';
            }, { message: 'Удаляем документ…', errorMessage: 'Не удалось удалить документ.' });
            if (restoreFocus && getCurrentChat() === chat && controls.panel.open &&
                (document.activeElement === document.body || document.activeElement === remove)) controls.add.focus();
          });
          row.append(remove);
        }
        return row;
      });
      controls.list.replaceChildren(...items);
    } catch (error) {
      if (current === generation && isCurrent(chat, scope)) {
        listedScope = '';
        if (!pending.has(chat.id)) showError('Не удалось загрузить список документов.', error);
      }
    }
  }

  function render() {
    if (!controls) return;
    const chat = getCurrentChat();
    const scope = scopeKey(chat);
    if (controls.scope !== scope || controls.chat !== chat) {
      generation++;
      listedScope = '';
      controls.scope = scope;
      controls.chat = chat;
      controls.status.textContent = '';
      controls.list.replaceChildren();
    }
    const disabled = !canChange(chat);
    controls.toggle.checked = chat?.documentMode === true;
    controls.toggle.disabled = disabled;
    controls.research.checked = chat?.documentResearch === true;
    controls.research.disabled = disabled || !controls.toggle.checked;
    controls.researchLabel.hidden = !controls.toggle.checked;
    controls.researchHint.hidden = !controls.toggle.checked || !controls.research.checked;
    controls.add.disabled = disabled;
    controls.panel.querySelector('summary').textContent = controls.toggle.checked ? 'Локальные документы · включено' : 'Локальные документы';
    for (const remove of controls.list.querySelectorAll('button')) remove.disabled = disabled;
    const operation = pending.get(chat?.id);
    const active = operation?.chat === chat ? operation : null;
    renderProgress(active);
    if (!active && !state.storage.enabled && !state.storage.loading) {
      if (controls.status.textContent !== storageUnavailable) controls.status.textContent = storageUnavailable;
    } else if (controls.status.textContent === storageUnavailable) controls.status.textContent = '';
    if (controls.panel.open && chat && state.storage.enabled && listedScope !== scope) {
      listedScope = scope;
      void renderList(chat, scope);
    }
  }

  function bind() {
    const panel = document.getElementById('documentReadingPanel');
    if (!panel || controls) return;
    const toggle = document.getElementById('documentReadingModeToggle');
    const research = document.getElementById('documentResearchToggle');
    const input = document.getElementById('documentReadingInput');
    const add = document.getElementById('documentReadingAdd');
    const cancel = document.getElementById('documentReadingCancel');
    controls = {
      panel, toggle, research, input, add, cancel,
      researchLabel: document.getElementById('documentResearchLabel'),
      researchHint: document.getElementById('documentResearchHint'),
      status: document.getElementById('documentReadingStatus'),
      progress: document.getElementById('documentReadingProgress'),
      counter: document.getElementById('documentReadingCounter'),
      list: document.getElementById('documentReadingList'),
    };
    panel.addEventListener('toggle', () => { if (panel.open) listedScope = ''; render(); });
    let pickerScope = '';
    add.addEventListener('click', () => {
      const chat = getCurrentChat();
      if (!canChange(chat)) return;
      pickerScope = scopeKey(chat);
      input.click();
    });
    input.addEventListener('cancel', () => { pickerScope = ''; });
    input.addEventListener('change', () => {
      const file = input.files[0];
      input.value = '';
      const chat = getCurrentChat();
      const expectedScope = pickerScope;
      pickerScope = '';
      if (!file || !chat || (expectedScope && expectedScope !== scopeKey(chat))) return;
      const scope = scopeFor(chat);
      const controller = new AbortController();
      void mutate(chat, async operation => {
        await persistChat(chat);
        controller.signal.throwIfAborted();
        const result = await window.LocalChatAI.documents.importFile(file, {
          ...scope,
          signal: controller.signal,
          onProgress(progress) {
            if (controller.signal.aborted || !phaseLabels[progress.phase]) return;
            operation.progress = progress;
            if (getCurrentChat() === chat) renderProgress(operation);
          },
        });
        if (!result.document) return result.warning?.message || result.extractionWarning || 'В документе нет текста для чтения.';
        const success = `Документ «${result.document.name}» добавлен.`;
        return result.extractionWarning ? `${success} ${result.extractionWarning}` : success;
      }, { controller, fileName: file.name, progress: { phase: 'reading' }, errorMessage: 'Не удалось добавить документ.' });
    });
    cancel.addEventListener('click', () => {
      const chat = getCurrentChat();
      const operation = pending.get(chat?.id);
      if (!operation?.controller || operation.chat !== chat) return;
      operation.controller.abort();
      renderProgress(operation);
    });
    function persistMode(field, enabled, enabledText, disabledText) {
      const chat = getCurrentChat();
      const previous = chat?.[field];
      void mutate(chat, async () => {
        chat[field] = enabled;
        try {
          await persistChat(chat);
        } catch (error) {
          chat[field] = previous;
          throw error;
        }
        return enabled ? enabledText : disabledText;
      }, { message: 'Сохраняем режим чтения…', errorMessage: 'Не удалось изменить режим чтения.' });
    }
    toggle.addEventListener('change', () => persistMode('documentMode', toggle.checked, 'Режим чтения включен.', 'Режим чтения выключен.'));
    research.addEventListener('change', () => persistMode('documentResearch', research.checked, 'Углубленный поиск включен.', 'Включен обычный поиск.'));
    render();
  }

  return { bind, render, isPending: chatId => pending.has(chatId), hasPending: () => pending.size > 0 };
})();
