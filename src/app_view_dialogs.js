'use strict';

function setVisibility(target, visible, {
  visibleClass = null,
  hiddenClass = null,
  useHiddenAttr = false,
  syncAriaHidden = true,
  expandedTarget = null,
} = {}) {
  if (!(target instanceof HTMLElement)) return;
  const isVisible = Boolean(visible);
  if (visibleClass) target.classList.toggle(visibleClass, isVisible);
  if (hiddenClass) target.classList.toggle(hiddenClass, !isVisible);
  if (useHiddenAttr) target.hidden = !isVisible;
  if (syncAriaHidden) target.setAttribute('aria-hidden', String(!isVisible));
  if (expandedTarget instanceof HTMLElement) expandedTarget.setAttribute('aria-expanded', String(isVisible));
}

function createDialogController({dom, document}) {
  const focusableSelector = 'button:not([disabled]),summary,input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[href],[tabindex]:not([tabindex="-1"])';
  const focusReturn = new WeakMap();
  let lastOpener = null;
  let lastOpenerAt = 0;

  function addSafeEventListener(target, type, listener, options) {
    if (target && typeof target.addEventListener === 'function') target.addEventListener(type, listener, options);
  }



  function isFocusableVisible(el) {
    const closedDetails = el instanceof HTMLElement ? el.closest('details:not([open])') : null;
    return el instanceof HTMLElement && el.isConnected && !el.closest('[inert]') && el.getClientRects().length > 0 && (!closedDetails || el.matches('details > summary'));
  }

  function rememberPotentialOpener(event) {
    const target = event.target instanceof Element ? event.target.closest(focusableSelector) : null;
    if (target instanceof HTMLElement) {
      lastOpener = target;
      lastOpenerAt = Date.now();
    }
  }

  function firstFocusableWithin(root) {
    return Array.from(root?.querySelectorAll?.(focusableSelector) || []).find(isFocusableVisible) || null;
  }

  function focusWithin(root, preferred) {
    const target = isFocusableVisible(preferred) ? preferred : firstFocusableWithin(root);
    if (target) setTimeout(() => target.focus({ preventScroll: true }), 0);
  }

  function trapFocusWithin(root, event) {
    const items = Array.from(root?.querySelectorAll?.(focusableSelector) || []).filter(isFocusableVisible);
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !root.contains(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (active === last || !root.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  function activeBackdrop() {
    const visible = Array.from(document.querySelectorAll('.dialog-backdrop.visible,.command-backdrop.visible,.lightbox-backdrop.visible'))
      .filter((el) => el instanceof HTMLElement && el.isConnected && el.getClientRects().length > 0);
    return visible.at(-1) || null;
  }

  function lockBackgroundChatScroll() {
    const chatScroll = document.querySelector('#chatScroll');
    if (!(chatScroll instanceof HTMLElement)) return;
    if (!chatScroll._modalScrollLockCount) {
      chatScroll._modalScrollLockTop = chatScroll.scrollTop;
      if (!chatScroll._modalScrollLockHandler) {
        chatScroll._modalScrollLockHandler = () => {
          if (chatScroll.classList.contains('modal-scroll-locked')) {
            chatScroll.scrollTop = chatScroll._modalScrollLockTop || 0;
          }
        };
        chatScroll.addEventListener('scroll', chatScroll._modalScrollLockHandler, { passive: true });
      }
      chatScroll.classList.add('modal-scroll-locked');
    }
    chatScroll._modalScrollLockCount = (chatScroll._modalScrollLockCount || 0) + 1;
    chatScroll._modalScrollLockTop = chatScroll.scrollTop;
  }

  function unlockBackgroundChatScroll() {
    const chatScroll = document.querySelector('#chatScroll');
    if (!(chatScroll instanceof HTMLElement)) return;
    chatScroll._modalScrollLockCount = Math.max(0, (chatScroll._modalScrollLockCount || 0) - 1);
    if (chatScroll._modalScrollLockCount > 0) return;
    chatScroll.classList.remove('modal-scroll-locked');
    if (chatScroll._modalScrollLockHandler) {
      chatScroll.removeEventListener('scroll', chatScroll._modalScrollLockHandler);
      delete chatScroll._modalScrollLockHandler;
    }
    delete chatScroll._modalScrollLockTop;
    delete chatScroll._modalScrollLockCount;
  }

  function openerCandidate(opener) {
    return Date.now() - lastOpenerAt < 1000 && isFocusableVisible(lastOpener) ? lastOpener : opener;
  }

  function rememberOpener(backdrop, opener = document.activeElement) {
    if (backdrop && opener instanceof HTMLElement && !backdrop.contains(opener)) focusReturn.set(backdrop, opener);
  }

  function showBackdrop(backdrop, { focusTarget = null, opener = document.activeElement } = {}) {
    if (!backdrop) return;
    rememberOpener(backdrop, openerCandidate(opener));
    const wasVisible = backdrop.classList.contains('visible');
    setVisibility(backdrop, true, { visibleClass: 'visible', syncAriaHidden: true });
    if (!wasVisible) lockBackgroundChatScroll();
    focusWithin(backdrop, focusTarget);
  }

  function nearestScrollableElement(target) {
    let node = target instanceof Element ? target : target?.parentElement || null;
    while (node && node !== document.body) {
      if (node instanceof HTMLElement) {
        const style = document.defaultView.getComputedStyle(node);
        const canScrollY = node.scrollHeight > node.clientHeight && /(auto|scroll)/.test(style.overflowY);
        const canScrollX = node.scrollWidth > node.clientWidth && /(auto|scroll)/.test(style.overflowX);
        if (node._scrollContainmentBound || canScrollY || canScrollX) return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  function canScrollWithWheel(node, event) {
    if (!(node instanceof HTMLElement) || node._scrollContainmentBound) return false;
    const down = Number(event.deltaY || 0) > 0;
    const up = Number(event.deltaY || 0) < 0;
    const right = Number(event.deltaX || 0) > 0;
    const left = Number(event.deltaX || 0) < 0;
    return (down && node.scrollTop + node.clientHeight < node.scrollHeight)
      || (up && node.scrollTop > 0)
      || (right && node.scrollLeft + node.clientWidth < node.scrollWidth)
      || (left && node.scrollLeft > 0);
  }

  function containActiveBackdropScroll(event) {
    const backdrop = activeBackdrop();
    if (!backdrop || !backdrop.contains(event.target)) return;
    const scrollable = nearestScrollableElement(event.target);
    // Always block background scroll chaining; manually scroll only unbound inner panels.
    if (event.type === 'wheel' && scrollable && !scrollable._scrollContainmentBound && canScrollWithWheel(scrollable, event)) {
      scrollable.scrollTop += Number(event.deltaY || 0);
      scrollable.scrollLeft += Number(event.deltaX || 0);
    }
    if (event.type === 'touchmove' && scrollable && !scrollable._scrollContainmentBound) {
      return;
    }
    event.preventDefault();
  }

  function fallbackFocus(backdrop) {
    const active = document.activeElement;
    if (active instanceof HTMLElement && backdrop?.contains(active)) active.blur();
    const target = Array.from(document.querySelectorAll(focusableSelector))
      .find(el => !backdrop?.contains(el) && isFocusableVisible(el));
    if (target) target.focus({ preventScroll: true });
  }

  function hideBackdrop(backdrop, { returnFocus = true } = {}) {
    if (!backdrop) return;
    const wasVisible = backdrop.classList.contains('visible');
    setVisibility(backdrop, false, { visibleClass: 'visible', syncAriaHidden: true });
    if (!wasVisible) return;
    unlockBackgroundChatScroll();
    const target = focusReturn.get(backdrop);
    focusReturn.delete(backdrop);
    if (returnFocus) {
      setTimeout(() => {
        if (isFocusableVisible(target)) target.focus({ preventScroll: true });
        else fallbackFocus(backdrop);
      }, 0);
    } else {
      fallbackFocus(backdrop);
    }
  }

  function openImageLightbox(src, alt, opener = document.activeElement) {
    if (!dom.imageLightboxBackdrop || !dom.imageLightboxImage) return;
    const label = String(alt || 'Изображение').trim() || 'Изображение';
    dom.imageLightboxImage.src = src;
    dom.imageLightboxImage.alt = label;
    dom.imageLightboxImage.hidden = false;
    if (dom.imageLightboxTitle) dom.imageLightboxTitle.textContent = label;
    showBackdrop(dom.imageLightboxBackdrop, { focusTarget: dom.imageLightboxCloseBtn, opener });
  }

  function closeImageLightbox() {
    if (!dom.imageLightboxBackdrop) return;
    hideBackdrop(dom.imageLightboxBackdrop);
    if (dom.imageLightboxImage) {
      dom.imageLightboxImage.hidden = true;
      dom.imageLightboxImage.removeAttribute('src');
    }
  }

  addSafeEventListener(document, 'pointerdown', rememberPotentialOpener, true);
  addSafeEventListener(document, 'mousedown', rememberPotentialOpener, true);
  addSafeEventListener(document, 'click', rememberPotentialOpener, true);
  addSafeEventListener(document, 'wheel', containActiveBackdropScroll, { capture: true, passive: false });
  addSafeEventListener(document, 'touchmove', containActiveBackdropScroll, { capture: true, passive: false });

  return {
    focusableSelector,
    isFocusableVisible,
    focusWithin,
    trapFocusWithin,
    activeBackdrop,
    setVisibility,
    showBackdrop,
    hideBackdrop,
    openImageLightbox,
    closeImageLightbox,
  };
}

window.LocalChatAI = window.LocalChatAI || {};
window.LocalChatAI.viewDialogs = {
  createDialogController,
  setVisibility,
};
