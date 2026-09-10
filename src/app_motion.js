// app_motion.js - small, interruptible interaction motion layer
(function attachLocalMotion(global) {
  'use strict';

  const anime = global.anime;
  if (!anime || typeof anime.animate !== 'function') return;

  const reducedMotionQuery = typeof global.matchMedia === 'function'
    ? global.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };
  const runningAnimations = new WeakMap();
  const motionVersions = new WeakMap();

  function reducedMotion() {
    return Boolean(reducedMotionQuery.matches);
  }

  function cancelRunning(element) {
    motionVersions.set(element, (motionVersions.get(element) || 0) + 1);
    const animation = runningAnimations.get(element);
    if (animation && typeof animation.cancel === 'function') animation.cancel();
    runningAnimations.delete(element);
  }

  function applyPanelState(panel, visible) {
    panel.style.opacity = visible ? '1' : '0';
    panel.style.transform = visible ? 'translateY(0) scale(1)' : 'translateY(-8px) scale(.985)';
    panel.style.clipPath = visible ? 'inset(0 0 0 0)' : 'inset(0 0 100% 0)';
  }

  function clearPanelState(panel) {
    panel.style.removeProperty('opacity');
    panel.style.removeProperty('transform');
    panel.style.removeProperty('clip-path');
  }

  function animatePanel(panel, visible, onComplete) {
    cancelRunning(panel);
    if (reducedMotion()) {
      applyPanelState(panel, visible);
      onComplete();
      return;
    }

    const version = (motionVersions.get(panel) || 0) + 1;
    motionVersions.set(panel, version);

    const from = visible
      ? { opacity: 0, translateY: -8, scale: 0.985, clipPath: 'inset(0 0 100% 0)' }
      : { opacity: 1, translateY: 0, scale: 1, clipPath: 'inset(0 0 0 0)' };
    const to = visible
      ? { opacity: 1, translateY: 0, scale: 1, clipPath: 'inset(0 0 0 0)' }
      : { opacity: 0, translateY: -5, scale: 0.99, clipPath: 'inset(0 0 100% 0)' };
    applyPanelState(panel, visible);
    Object.assign(panel.style, {
      opacity: String(from.opacity),
      transform: `translateY(${from.translateY}px) scale(${from.scale})`,
      clipPath: from.clipPath,
    });
    const animation = anime.animate(panel, {
      ...to,
      duration: visible ? 220 : 150,
      ease: 'out(3)',
      onComplete: () => {
        if (motionVersions.get(panel) !== version) return;
        runningAnimations.delete(panel);
        onComplete();
      },
    });
    runningAnimations.set(panel, animation);
  }

  function setupComposerToolsMotion() {
    const menu = global.document.querySelector('.composer-tools-menu');
    const summary = menu?.querySelector('summary');
    const panel = menu?.querySelector('.composer-tools-popover');
    if (!menu || !summary || !panel) return;

    let desiredOpen = Boolean(menu.open);
    const syncAria = () => summary.setAttribute('aria-expanded', String(menu.open));
    const closeImmediately = () => {
      cancelRunning(panel);
      menu.open = false;
      syncAria();
      clearPanelState(panel);
    };
    const open = () => {
      desiredOpen = true;
      cancelRunning(panel);
      menu.open = true;
      syncAria();
      animatePanel(panel, true, () => clearPanelState(panel));
    };
    const close = () => {
      desiredOpen = false;
      if (!menu.open) return;
      animatePanel(panel, false, closeImmediately);
    };

    summary.addEventListener('click', (event) => {
      event.preventDefault();
      if (desiredOpen) close();
      else open();
    });
    menu.addEventListener('toggle', () => {
      desiredOpen = menu.open;
      syncAria();
    });
    syncAria();
  }

  function animateModelOptions(container) {
    if (!container || container.hidden || reducedMotion()) return;
    const options = [...container.querySelectorAll('.model-search-option, .top-model-option')];
    if (!options.length) return;
    options.forEach((option) => {
      cancelRunning(option);
      option.style.opacity = '0';
      option.style.transform = 'translateY(4px)';
    });
    const animation = anime.animate(options, {
      opacity: [0, 1],
      translateY: [4, 0],
      delay: anime.stagger(12, { start: 0, from: 'first' }),
      duration: 150,
      ease: 'out(3)',
      onComplete: () => options.forEach((option) => {
        option.style.removeProperty('opacity');
        option.style.removeProperty('transform');
      }),
    });
    options.forEach((option) => runningAnimations.set(option, animation));
  }

  function setupModelOptionMotion() {
    const containers = [
      global.document.getElementById('modelSearchResults'),
      global.document.getElementById('topModelSearchResults'),
    ].filter(Boolean);
    containers.forEach((container) => {
      const observer = new MutationObserver(() => animateModelOptions(container));
      observer.observe(container, { childList: true });
    });
  }

  function init() {
    setupComposerToolsMotion();
    setupModelOptionMotion();
  }

  if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(window);
