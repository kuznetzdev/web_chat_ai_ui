import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { createProjectRootStore, createSessionMonitor, createStaticServer } from '../server.js';
import {
  BrowserController,
  closeServer,
  findBrowserExecutable,
  listen,
  openApp,
  waitForAppReady,
} from './browser_harness.mjs';

async function moveMouse(page, x, y) {
  await page.connection.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, page.sessionId);
}

export async function runSuite() {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    console.log('browser_agent_editor_tooltips: SKIP (Chromium-compatible browser was not found)');
    return;
  }
  const root = resolve(import.meta.dirname, '..');
  const projectRootStore = createProjectRootStore({
    env: {}, argv: [], cwd: root,
    localFile: join(tmpdir(), `web-chat-agent-tooltips-${process.pid}.json`),
    token: 'agent-tooltips-test-token',
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 60_000, startupGraceMs: 60_000 });
  const workspaceBackupDir = await mkdtemp(join(tmpdir(), `web-chat-agent-tooltip-backups-${process.pid}-`));
  const server = createStaticServer(root, { projectRootStore, sessionMonitor, workspaceBackupDir });
  let browser = null;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 390, height: 740, mobile: true }, projectRootStore.token);
    await waitForAppReady(page);
    await page.evaluate(`openAgentDialog(null)`);
    await page.waitFor('document.querySelector("#agentDialogBackdrop")?.classList.contains("visible")');
    await page.setChecked('#agentAdvancedToggle', true);
    await page.setChecked('#agentRetrievalToggle', true);

    for (const theme of ['light', 'dark']) {
      const pointer = await page.evaluate(`(async() => {
        document.documentElement.dataset.theme = ${JSON.stringify(theme)};
        const triggers = [...document.querySelectorAll('#agentDialogBox .agent-field-help')];
        const trigger = triggers.at(-1);
        trigger?.scrollIntoView({ block: 'center' });
        await new Promise((resolveFrame) => requestAnimationFrame(() => requestAnimationFrame(resolveFrame)));
        const rect = trigger?.getBoundingClientRect();
        return { x: rect ? rect.left + rect.width / 2 : 0, y: rect ? rect.top + rect.height / 2 : 0 };
      })()`);
      await moveMouse(page, pointer.x, pointer.y);
      await page.waitFor('!document.querySelector("body > .agent-field-tooltip-layer")?.hidden');
      const result = await page.evaluate(`(() => {
        const triggers = [...document.querySelectorAll('#agentDialogBox .agent-field-help')];
        const trigger = triggers.at(-1);
        const portal = document.querySelector('body > .agent-field-tooltip-layer');
        const tooltip = portal ? getComputedStyle(portal) : null;
        const rect = portal?.getBoundingClientRect();
        const described = triggers.map((node) => document.getElementById(node.getAttribute('aria-describedby') || '')?.textContent?.trim() || '');
        const descriptionsMatch = triggers.every((node) => document.getElementById(node.getAttribute('aria-describedby') || '')?.textContent?.trim() === node.dataset.tooltip?.trim());
        const hoverVisible = Boolean(portal && !portal.hidden && portal.classList.contains('is-visible'));
        const background = tooltip?.backgroundColor || '';
        const backgroundParts = background.match(/[\\d.]+/g) || [];
        const visual = {
          position: tooltip?.position || '',
          visibility: tooltip?.visibility || '',
          opacity: tooltip?.opacity || '',
          whiteSpace: tooltip?.whiteSpace || '',
          overflowWrap: tooltip?.overflowWrap || '',
          maxWidth: tooltip?.maxWidth || '',
          background,
          backgroundAlpha: backgroundParts.length === 4 ? Number(backgroundParts[3]) : 1,
          color: tooltip?.color || '',
        };
        return {
          count: triggers.length,
          labels: triggers.map((node) => node.getAttribute('aria-label') || ''),
          described,
          descriptionsMatch,
          uniqueDescriptions: new Set(triggers.map((node) => node.getAttribute('aria-describedby'))).size,
          portalExists: Boolean(portal),
          portalRole: portal?.getAttribute('role') || '',
          portalOutsideDialog: Boolean(portal?.parentElement === document.body && !document.querySelector('#agentDialogBox')?.contains(portal)),
          textMatches: portal?.textContent?.trim() === trigger?.dataset.tooltip?.trim(),
          hoverVisible,
          ...visual,
          width: rect?.width || 0,
          insideViewport: Boolean(rect && rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight),
          horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        };
      })()`);
      await moveMouse(page, 1, 1);
      await page.waitFor('document.querySelector("body > .agent-field-tooltip-layer")?.hidden');
      const focusVisible = await page.evaluate(`(() => {
        const trigger = [...document.querySelectorAll('#agentDialogBox .agent-field-help')].at(-1);
        const portal = document.querySelector('body > .agent-field-tooltip-layer');
        trigger?.blur();
        trigger?.focus();
        const visible = Boolean(portal && !portal.hidden && portal.classList.contains('is-visible'));
        trigger?.blur();
        return visible;
      })()`);
      assert.equal(result.count, 8, `${theme}: only the eight ambiguous agent fields need help`);
      assert.equal(result.labels.every((label) => label.startsWith('Подсказка: ')), true, `${theme}: help triggers need useful names`);
      assert.equal(result.described.every((text) => text.length >= 24), true, `${theme}: every trigger needs concise practical help`);
      assert.equal(result.descriptionsMatch, true, `${theme}: aria descriptions must match tooltip text`);
      assert.equal(result.uniqueDescriptions, result.count, `${theme}: descriptions must not be shared accidentally`);
      assert.equal(result.portalExists, true, `${theme}: body tooltip portal must exist`);
      assert.equal(result.portalRole, 'tooltip', `${theme}: portal must expose tooltip semantics`);
      assert.equal(result.portalOutsideDialog, true, `${theme}: portal must escape the scrolling editor`);
      assert.equal(result.textMatches, true, `${theme}: portal text must match the trigger`);
      assert.equal(result.hoverVisible, true, `${theme}: hover must show the portal`);
      assert.equal(focusVisible, true, `${theme}: blur then focus must show the portal`);
      assert.equal(result.position, 'fixed', `${theme}: tooltip must escape the scrolling editor`);
      assert.equal(result.visibility, 'visible', `${theme}: focused tooltip must be visible`);
      assert.equal(result.opacity, '1', `${theme}: focused tooltip must be opaque`);
      assert.equal(result.whiteSpace, 'normal', `${theme}: long help must wrap`);
      assert.equal(result.overflowWrap, 'anywhere', `${theme}: long words must wrap`);
      assert.notEqual(result.maxWidth, 'none', `${theme}: tooltip must fit a narrow viewport`);
      assert.notEqual(result.background, 'rgba(0, 0, 0, 0)', `${theme}: tooltip needs a readable surface`);
      assert.equal(result.backgroundAlpha, 1, `${theme}: tooltip surface must be fully opaque`);
      assert.notEqual(result.color, result.background, `${theme}: tooltip text and surface must differ`);
      assert.equal(result.width <= 320.5, true, `${theme}: tooltip width must stay bounded`);
      assert.equal(result.insideViewport, true, `${theme}: tooltip must stay inside the viewport`);
      assert.equal(result.horizontalOverflow, false, `${theme}: tooltip must not widen the page`);
    }

    const geometryTargets = await page.evaluate(`(() => {
      const triggers = [...document.querySelectorAll('#agentDialogBox .agent-field-help')];
      const longest = triggers.reduce((best, node, index) => (node.dataset.tooltip?.length || 0) > (triggers[best].dataset.tooltip?.length || 0) ? index : best, 0);
      return [...new Set([0, longest, triggers.length - 1])].map((index, order) => ({ index, block: ['start', 'center', 'end'][order] || 'nearest' }));
    })()`);
    for (const sample of geometryTargets) {
      const pointer = await page.evaluate(`(async() => {
        const trigger = [...document.querySelectorAll('#agentDialogBox .agent-field-help')][${sample.index}];
        const scroller = document.querySelector('#agentDialogBox > .fields');
        const block = ${JSON.stringify(sample.block)};
        const triggerRect = trigger.getBoundingClientRect();
        const scrollerRect = scroller.getBoundingClientRect();
        const targetY = block === 'start'
          ? scrollerRect.top + triggerRect.height / 2 + 8
          : block === 'end'
            ? scrollerRect.bottom - triggerRect.height / 2 - 8
            : scrollerRect.top + scrollerRect.height / 2;
        scroller.scrollTop += triggerRect.top + triggerRect.height / 2 - targetY;
        await new Promise((resolveFrame) => requestAnimationFrame(() => requestAnimationFrame(resolveFrame)));
        const rect = trigger.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const hitNode = document.elementFromPoint(x, y);
        return { x, y, text: trigger.dataset.tooltip, hit: hitNode?.closest('.agent-field-help') === trigger, hitNode: hitNode?.id || hitNode?.className || hitNode?.tagName || '' };
      })()`);
      assert.equal(pointer.hit, true, `trigger ${sample.index}: scroll position must expose the real hover target (${JSON.stringify(pointer)})`);
      await moveMouse(page, pointer.x, pointer.y);
      await page.waitFor(`document.querySelector("body > .agent-field-tooltip-layer")?.textContent === ${JSON.stringify(pointer.text)}`);
      const geometry = await page.evaluate(`(() => {
        const rect = document.querySelector('body > .agent-field-tooltip-layer').getBoundingClientRect();
        return { inside: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight };
      })()`);
      assert.equal(geometry.inside, true, `trigger ${sample.index}: real hover tooltip must stay inside the viewport`);
      await moveMouse(page, 1, 1);
      await page.waitFor('document.querySelector("body > .agent-field-tooltip-layer")?.hidden');
    }

    const priorityPointer = await page.evaluate(`(async() => {
      const triggers = [...document.querySelectorAll('#agentDialogBox .agent-field-help')];
      triggers[0].scrollIntoView({ block: 'center' });
      await new Promise((resolveFrame) => requestAnimationFrame(() => requestAnimationFrame(resolveFrame)));
      const rect = triggers[0].getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, hoverText: triggers[0].dataset.tooltip, focusText: triggers[1].dataset.tooltip };
    })()`);
    await moveMouse(page, priorityPointer.x, priorityPointer.y);
    await page.waitFor(`document.querySelector("body > .agent-field-tooltip-layer")?.textContent === ${JSON.stringify(priorityPointer.hoverText)}`);
    const focusedText = await page.evaluate(`(() => {
      const trigger = [...document.querySelectorAll('#agentDialogBox .agent-field-help')][1];
      trigger.focus({ preventScroll: true });
      return document.querySelector('body > .agent-field-tooltip-layer')?.textContent || '';
    })()`);
    assert.equal(focusedText, priorityPointer.focusText, 'keyboard focus must override hover on another trigger');
    await page.evaluate(`document.activeElement?.blur()`);
    await moveMouse(page, 1, 1);
    await page.waitFor('document.querySelector("body > .agent-field-tooltip-layer")?.hidden');

    const edgeGeometry = await page.evaluate(`(async() => {
      const scroller = document.querySelector('#agentDialogBox > .fields');
      const triggers = [...document.querySelectorAll('#agentDialogBox .agent-field-help')];
      const portal = document.querySelector('body > .agent-field-tooltip-layer');
      const frame = () => new Promise((resolveFrame) => requestAnimationFrame(resolveFrame));
      const measure = async(trigger, scrollTop) => {
        scroller.scrollTop = scrollTop;
        await frame();
        await frame();
        const anchor = trigger.getBoundingClientRect();
        trigger.focus({ preventScroll: true });
        await frame();
        const rect = portal.getBoundingClientRect();
        trigger.blur();
        return {
          anchorTop: anchor.top,
          anchorBottom: anchor.bottom,
          inside: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
        };
      };
      const top = await measure(triggers[0], scroller.scrollHeight);
      const bottom = await measure(triggers.at(-1), 0);
      return { top, bottom, viewportHeight: innerHeight };
    })()`);
    assert.equal(edgeGeometry.top.anchorTop < 0, true, 'top trigger must be scrolled above the viewport for this regression');
    assert.equal(edgeGeometry.top.inside, true, 'tooltip for an anchor above the viewport must be clamped inside');
    assert.equal(edgeGeometry.bottom.anchorBottom > edgeGeometry.viewportHeight, true, 'bottom trigger must be scrolled below the viewport for this regression');
    assert.equal(edgeGeometry.bottom.inside, true, 'tooltip for an anchor below the viewport must be clamped inside');

    const lifecyclePointer = await page.evaluate(`(() => {
      const trigger = [...document.querySelectorAll('#agentDialogBox .agent-field-help')].at(-1);
      trigger.focus();
      const rect = trigger.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await moveMouse(page, lifecyclePointer.x, lifecyclePointer.y);
    await page.waitFor('!document.querySelector("body > .agent-field-tooltip-layer")?.hidden');
    await moveMouse(page, 1, 1);
    const focusedLifecycle = await page.evaluate(`(() => {
      const trigger = [...document.querySelectorAll('#agentDialogBox .agent-field-help')].at(-1);
      const portal = document.querySelector('body > .agent-field-tooltip-layer');
      const pointerOutWhileFocusedVisible = Boolean(portal && !portal.hidden);
      trigger.blur();
      const focusOutWithoutHoverHidden = Boolean(portal?.hidden);
      return { pointerOutWhileFocusedVisible, focusOutWithoutHoverHidden };
    })()`);
    await moveMouse(page, lifecyclePointer.x, lifecyclePointer.y);
    await page.waitFor('!document.querySelector("body > .agent-field-tooltip-layer")?.hidden');
    await moveMouse(page, 1, 1);
    await page.waitFor('document.querySelector("body > .agent-field-tooltip-layer")?.hidden');
    const escapeLifecycle = await page.evaluate(`(async() => {
      const trigger = [...document.querySelectorAll('#agentDialogBox .agent-field-help')].at(-1);
      const portal = document.querySelector('body > .agent-field-tooltip-layer');
      const pointerOutWithoutFocusHidden = Boolean(portal?.hidden);
      trigger.focus();
      const firstEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      const firstDispatchResult = trigger.dispatchEvent(firstEscape);
      const afterFirstEscape = {
        hidden: Boolean(portal?.hidden),
        defaultPrevented: firstEscape.defaultPrevented,
        canceled: !firstDispatchResult,
        dialogOpen: document.querySelector('#agentDialogBackdrop')?.classList.contains('visible') === true,
        confirmationOpen: document.querySelector('#dialogBackdrop')?.classList.contains('visible') === true,
        focusKept: document.activeElement === trigger,
      };
      const secondEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      trigger.dispatchEvent(secondEscape);
      await Promise.resolve();
      return {
        pointerOutWithoutFocusHidden,
        afterFirstEscape,
        secondEscapeFollowedModalBehavior: document.querySelector('#dialogBackdrop')?.classList.contains('visible') === true || document.querySelector('#agentDialogBackdrop')?.classList.contains('visible') === false,
      };
    })()`);
    assert.equal(focusedLifecycle.pointerOutWhileFocusedVisible, true, 'pointerout must keep a focused tooltip visible');
    assert.equal(focusedLifecycle.focusOutWithoutHoverHidden, true, 'focusout without hover must hide the tooltip');
    assert.equal(escapeLifecycle.pointerOutWithoutFocusHidden, true, 'pointerout without focus must hide the tooltip');
    assert.deepEqual(escapeLifecycle.afterFirstEscape, { hidden: true, defaultPrevented: true, canceled: true, dialogOpen: true, confirmationOpen: false, focusKept: true }, 'first Escape must only dismiss the tooltip');
    assert.equal(escapeLifecycle.secondEscapeFollowedModalBehavior, true, 'second Escape must follow the existing modal behavior');
    page.assertNoBrowserErrors();
    console.log('browser_agent_editor_tooltips: PASS');
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        await closeServer(server);
      } finally {
        await rm(workspaceBackupDir, { recursive: true, force: true });
      }
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSuite().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
