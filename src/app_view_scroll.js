'use strict';
// app_view_scroll.js — scroll containment + jump-to-bottom helpers

(function exposeViewScroll(global) {
  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const CONTAINED_SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ']);

  function isEditableScrollTarget(el) {
    return Boolean(el?.closest?.('input,textarea,select,[contenteditable="true"]'));
  }

  function isInteractiveScrollTarget(el) {
    return Boolean(el?.closest?.('button,[role="button"],a[href],summary,[role="menuitem"],[role="option"],input,textarea,select,[contenteditable="true"]'));
  }

  function containedScrollStep(el, key) {
    const page = Math.max(48, Math.floor((el?.clientHeight || 320) * 0.85));
    if (key === 'ArrowDown') return 48;
    if (key === 'ArrowUp') return -48;
    if (key === 'PageDown' || key === ' ') return page;
    if (key === 'PageUp') return -page;
    if (key === 'Home') return -Number.MAX_SAFE_INTEGER;
    if (key === 'End') return Number.MAX_SAFE_INTEGER;
    return 0;
  }

  function scrollableOverflowValue(value) {
    return /(auto|scroll|overlay)/.test(String(value || ''));
  }

  function hasScrollableRange(node) {
    return node instanceof HTMLElement && (
      (node.scrollHeight > node.clientHeight && scrollableOverflowValue(getComputedStyle(node).overflowY)) ||
      (node.scrollWidth > node.clientWidth && scrollableOverflowValue(getComputedStyle(node).overflowX))
    );
  }

  function canScrollByDelta(node, deltaX, deltaY) {
    if (!(node instanceof HTMLElement)) return false;
    const maxTop = Math.max(0, node.scrollHeight - node.clientHeight);
    const maxLeft = Math.max(0, node.scrollWidth - node.clientWidth);
    return (deltaY > 0 && node.scrollTop < maxTop) ||
      (deltaY < 0 && node.scrollTop > 0) ||
      (deltaX > 0 && node.scrollLeft < maxLeft) ||
      (deltaX < 0 && node.scrollLeft > 0);
  }

  function firstScrollableDescendant(root, deltaX, deltaY) {
    for (const node of root.querySelectorAll('*')) {
      if (node instanceof HTMLElement && hasScrollableRange(node) && (canScrollByDelta(node, deltaX, deltaY) || (!deltaX && !deltaY))) {
        return node;
      }
    }
    return null;
  }

  function containedScrollTarget(root, target, deltaX = 0, deltaY = 0) {
    if (!(root instanceof HTMLElement)) return null;
    let node = target instanceof Element ? target : null;
    let fallback = null;
    while (node && root.contains(node)) {
      if (node instanceof HTMLElement && hasScrollableRange(node)) {
        if (canScrollByDelta(node, deltaX, deltaY)) return node;
        if (!fallback) fallback = node;
      }
      if (node === root) break;
      node = node.parentElement;
    }
    return fallback || firstScrollableDescendant(root, deltaX, deltaY) || firstScrollableDescendant(root, 0, 0);
  }

  function applyContainedScroll(target, deltaX, deltaY) {
    if (!(target instanceof HTMLElement)) return;
    if (deltaY === Number.MAX_SAFE_INTEGER) target.scrollTop = target.scrollHeight;
    else if (deltaY === -Number.MAX_SAFE_INTEGER) target.scrollTop = 0;
    else target.scrollTop += deltaY;
    if (deltaX) target.scrollLeft += deltaX;
  }

  function bindScrollContainment(el) {
    if (!el || el._scrollContainmentBound) return;
    el._scrollContainmentBound = true;
    let touchPoint = null;
    el.addEventListener('wheel', (event) => {
      const target = containedScrollTarget(el, event.target, event.deltaX, event.deltaY);
      event.preventDefault();
      event.stopPropagation();
      if (target) applyContainedScroll(target, event.deltaX, event.deltaY);
    }, { capture: true, passive: false });
    el.addEventListener('touchstart', (event) => {
      const t = event.touches?.[0];
      touchPoint = t ? { x: t.clientX, y: t.clientY, target: event.target } : null;
    }, { passive: true });
    el.addEventListener('touchmove', (event) => {
      const t = event.touches?.[0];
      if (!t || !touchPoint) return;
      const deltaX = touchPoint.x - t.clientX;
      const deltaY = touchPoint.y - t.clientY;
      const target = containedScrollTarget(el, touchPoint.target || event.target, deltaX, deltaY);
      event.preventDefault();
      event.stopPropagation();
      if (target) applyContainedScroll(target, deltaX, deltaY);
      touchPoint = { x: t.clientX, y: t.clientY, target: touchPoint.target || event.target };
    }, { capture: true, passive: false });
    el.addEventListener('touchend', () => { touchPoint = null; }, { passive: true });
    el.addEventListener('touchcancel', () => { touchPoint = null; }, { passive: true });
    el.addEventListener('keydown', (event) => {
      if (!CONTAINED_SCROLL_KEYS.has(event.key) || isEditableScrollTarget(event.target) || isInteractiveScrollTarget(event.target)) return;
      const step = containedScrollStep(containedScrollTarget(el, event.target) || el, event.key);
      if (!step) return;
      const target = containedScrollTarget(el, event.target, 0, step);
      event.preventDefault();
      event.stopPropagation();
      if (target) applyContainedScroll(target, 0, step);
    });
  }

  function createScrollToBottomController({
    thresholdPx = 360,
    animationMs = 180,
    getScrollEl,
    getButtonEl,
    prefersReducedMotion,
  }) {
    let animationFrame = 0;
    let animating = false;

    function cancelAnimation() {
      if (animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
      animating = false;
    }

    function distanceFromBottom() {
      const el = getScrollEl?.();
      if (!(el instanceof HTMLElement)) return 0;
      return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
    }

    function updateButton() {
      const button = getButtonEl?.();
      if (!(button instanceof HTMLElement)) return;
      const show = distanceFromBottom() > thresholdPx || animating;
      button.classList.toggle('hidden', !show);
      button.setAttribute('aria-hidden', String(!show));
    }

    function scrollInstant() {
      const el = getScrollEl?.();
      if (!(el instanceof HTMLElement)) return;
      el.scrollTop = el.scrollHeight;
      cancelAnimation();
      updateButton();
    }

    function animate() {
      const el = getScrollEl?.();
      if (!(el instanceof HTMLElement)) return;
      if (typeof prefersReducedMotion === 'function' && prefersReducedMotion()) {
        scrollInstant();
        return;
      }
      cancelAnimation();
      animating = true;
      updateButton();
      const start = el.scrollTop;
      const end = el.scrollHeight - el.clientHeight;
      const delta = end - start;
      if (delta <= 1) {
        cancelAnimation();
        updateButton();
        return;
      }
      const startedAt = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - startedAt) / animationMs);
        const ease = 1 - Math.pow(1 - t, 3);
        el.scrollTop = start + delta * ease;
        if (t < 1) {
          animationFrame = requestAnimationFrame(tick);
          return;
        }
        cancelAnimation();
        updateButton();
      };
      animationFrame = requestAnimationFrame(tick);
    }

    return {
      updateButton,
      animate,
      scrollInstant,
      cancelAnimation,
      get animating() { return animating; },
      thresholdPx,
      animationMs,
    };
  }

  ns.viewScroll = Object.freeze({
    isEditableScrollTarget,
    isInteractiveScrollTarget,
    containedScrollStep,
    scrollableOverflowValue,
    hasScrollableRange,
    canScrollByDelta,
    firstScrollableDescendant,
    containedScrollTarget,
    applyContainedScroll,
    bindScrollContainment,
    createScrollToBottomController,
    CONTAINED_SCROLL_KEYS,
  });
})(typeof window !== 'undefined' ? window : globalThis);
