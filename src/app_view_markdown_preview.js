'use strict';

function createMarkdownPreviewController({dom, escapeHtml, renderMarkdown}) {
  const state = { enabled: false, lastRender: 0, throttleMs: 120 };
  let timer = null;

  function update() {
    if (!state.enabled) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const text = dom.messageInput.value;
      const len = text.length;
      if (len > 20000) {
        dom.markdownPreviewBody.textContent = 'Текст слишком большой для preview (>20k символов)';
        return;
      }
      if (len > 5000) {
        dom.markdownPreviewBody.innerHTML = '<p>' + escapeHtml(text).replace(/\n/g, '<br>') + '</p>';
        return;
      }
      state.lastRender = Date.now();
      dom.markdownPreviewBody.innerHTML = renderMarkdown(text, { allowFileArtifacts: false });
    }, state.throttleMs);
  }

  function setOpen(open) {
    state.enabled = Boolean(open);
    dom.markdownPreviewContainer.classList.toggle('hidden', !state.enabled);
    dom.previewToggleBtn.classList.toggle('active', state.enabled);
    dom.previewToggleBtn.setAttribute('aria-pressed', String(state.enabled));
    if (state.enabled) update();
    else clearTimeout(timer);
  }

  function toggle() {
    setOpen(!state.enabled);
  }

  function close() {
    setOpen(false);
    dom.previewToggleBtn?.focus({ preventScroll: true });
  }

  return { state, update, setOpen, toggle, close };
}

window.LocalChatAI = window.LocalChatAI || {};
window.LocalChatAI.viewMarkdownPreview = { createMarkdownPreviewController };
