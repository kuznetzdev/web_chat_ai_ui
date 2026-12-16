'use strict';

const documentReadingUi = (() => {
  let controls;
  let listedScope = '';
  let generation = 0;
  const pending = new Set();

  function scopeFor(chat) {
    return { chatId: chat.id, projectId: chat.projectId || '' };
  }

  function canChange(chat) {
    return Boolean(chat && state.storage.enabled && !state.storage.loading && !state.storage.workspaceRestoreInProgress &&
      !isBusy(chat.id) && !pending.has(chat.id));
  }

  function showError(error) {
    controls.status.textContent = String(error?.message || error);
    toast(controls.status.textContent, 'error', 5500);
  }

  async function mutate(chat, operation) {
    if (!canChange(chat)) return;
    pending.add(chat.id);
    render();
    try {
      const message = await operation();
      if (getCurrentChat() === chat && message) controls.status.textContent = message;
    } catch (error) {
      if (getCurrentChat() === chat) showError(error);
    } finally {
      pending.delete(chat.id);
      listedScope = '';
      render();
    }
  }

  async function renderList(chat, scope) {
    const current = ++generation;
    try {
      const documents = await window.LocalChatAI.documents.listChatDocuments(scopeFor(chat));
      if (current !== generation || scope !== listedScope) return;
      const items = documents.map(documentRecord => {
        const row = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = documentRecord.name + (documentRecord.chatId ? '' : ' · проект');
        row.append(name);
        if (documentRecord.chatId === chat.id) {
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'btn btn-ghost btn-sm';
          remove.textContent = 'Удалить';
          remove.setAttribute('aria-label', `Удалить документ ${documentRecord.name}`);
          remove.disabled = !canChange(chat);
          remove.addEventListener('click', async () => {
            if (!canChange(chat) || getCurrentChat() !== chat) return;
            const confirmed = await confirmDialog('Удалить документ?', documentRecord.name, 'Удалить');
            if (confirmed && getCurrentChat() === chat) await mutate(chat, async () => {
              await idbDeleteDocumentCascade(documentRecord.id, { chatId: chat.id });
              return 'Документ удален.';
            });
          });
          row.append(remove);
        }
        return row;
      });
      controls.list.replaceChildren(...items);
    } catch (error) {
      if (current === generation) {
        listedScope = '';
        showError(error);
      }
    }
  }

  function render() {
    if (!controls) return;
    const chat = getCurrentChat();
    const scope = chat ? JSON.stringify([chat.id, chat.projectId]) : '';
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
    controls.add.disabled = disabled;
    controls.panel.querySelector('summary').textContent = controls.toggle.checked ? 'Локальные документы · включено' : 'Локальные документы';
    for (const remove of controls.list.querySelectorAll('button')) remove.disabled = disabled;
    if (!state.storage.enabled) controls.status.textContent = 'Локальное хранилище недоступно.';
    if (controls.panel.open && chat && state.storage.enabled && listedScope !== scope) {
      listedScope = scope;
      void renderList(chat, scope);
    }
  }

  function bind() {
    const panel = document.getElementById('documentReadingPanel');
    if (!panel || controls) return;
    const toggle = document.getElementById('documentReadingModeToggle');
    const input = document.getElementById('documentReadingInput');
    const add = document.getElementById('documentReadingAdd');
    controls = { panel, toggle, input, add, status: document.getElementById('documentReadingStatus'), list: document.getElementById('documentReadingList') };
    panel.addEventListener('toggle', () => { if (panel.open) listedScope = ''; render(); });
    add.addEventListener('click', () => { if (canChange(getCurrentChat())) input.click(); });
    input.addEventListener('change', () => {
      const file = input.files[0];
      input.value = '';
      const chat = getCurrentChat();
      if (!file || !chat) return;
      void mutate(chat, async () => {
        controls.status.textContent = 'Чтение и индексация документа…';
        await persistChat(chat);
        const result = await window.LocalChatAI.documents.importFile(file, scopeFor(chat));
        return result.warning?.message || result.extractionWarning || `Документ «${result.document.name}» добавлен.`;
      });
    });
    toggle.addEventListener('change', () => {
      const chat = getCurrentChat();
      const enabled = toggle.checked;
      const previous = chat?.documentMode;
      void mutate(chat, async () => {
        chat.documentMode = enabled;
        try {
          await persistChat(chat);
        } catch (error) {
          chat.documentMode = previous;
          throw error;
        }
        return enabled ? 'Режим чтения включен.' : 'Режим чтения выключен.';
      });
    });
    render();
  }

  return { bind, render, isPending: chatId => pending.has(chatId), hasPending: () => pending.size > 0 };
})();
