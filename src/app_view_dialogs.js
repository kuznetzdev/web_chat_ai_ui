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
  const focusableSelector = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const focusReturn = new WeakMap();
  let lastOpener = null;
  let lastOpenerAt = 0;

  function addSafeEventListener(target, type, listener, options) {
    if (target && typeof target.addEventListener === 'function') target.addEventListener(type, listener, options);
  }



  function isFocusableVisible(el) {
    return el instanceof HTMLElement && el.isConnected && !el.closest('[inert]') && el.getClientRects().length > 0;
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
    const visible = Array.from(document.querySelectorAll('.dialog-backdrop.visible,.command-backdrop.visible'))
      .filter(el => el instanceof HTMLElement && isFocusableVisible(el));
    return visible.at(-1) || null;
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
    setVisibility(backdrop, true, { visibleClass: 'visible', syncAriaHidden: true });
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
    if (event.type === 'wheel' && canScrollWithWheel(scrollable, event)) return;
    if (event.type === 'touchmove' && scrollable && !scrollable._scrollContainmentBound) return;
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
    if (dom.imageLightboxTitle) dom.imageLightboxTitle.textContent = label;
    showBackdrop(dom.imageLightboxBackdrop, { focusTarget: dom.imageLightboxCloseBtn, opener });
  }

  function closeImageLightbox() {
    if (!dom.imageLightboxBackdrop) return;
    hideBackdrop(dom.imageLightboxBackdrop);
    if (dom.imageLightboxImage) dom.imageLightboxImage.removeAttribute('src');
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
