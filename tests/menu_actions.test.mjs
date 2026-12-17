import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const marker = '/* Menus and dialogs */';
assert.ok(styles.includes(marker), 'Menu styles are included in the application');
const css = styles.slice(styles.indexOf(marker));
const rule = selector => {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, 'Missing visual role: ' + selector);
  return css.slice(start, css.indexOf('}', start) + 1);
};
assert.match(rule('.chat-menu-item-danger'), /var\(--danger/);
assert.match(rule('.data-menu-heading'), /font-weight:/);
assert.match(rule('.command-item.active'), /background:/);
assert.match(rule('.dialog-actions .btn-primary'), /background:/);
assert.match(rule('.dialog-actions .btn-danger'), /var\(--danger/);
assert.match(rule('.project-action-item{'), /border:/);
assert.match(rule('.insights-section-key'), /border/);
assert.match(rule('.command-kbd:empty'), /display:none/);
assert.match(rule('.data-menu-dropdown #exportWorkspaceBtn{'), /background:var\(--primary-soft2\)/);
assert.match(rule('.chat-menu-dropdown [data-action="delete"]'), /var\(--danger/);

if(process.env.BROWSER_MENU_POLISH==='1'){
  const {runBrowserAcceptanceSuite}=await import('./browser_harness.mjs');
  await runBrowserAcceptanceSuite('menu actions visual hierarchy',async({page})=>{
    await page.click('#closeSettingsBtn');
    await page.evaluate(`document.querySelector('#dataMenuTrigger').click()`);
    await page.waitFor(`document.querySelector('#dataMenuTrigger').getAttribute('aria-expanded')==='true'`);
    for(const theme of ['light','dark']){
      const result=await page.evaluate(`(() => {
        document.documentElement.dataset.theme=${JSON.stringify(theme)};
        const menu=document.querySelector('#dataMenuDropdown');
        const danger=menu.querySelector('.chat-menu-item-danger');
        const normal=menu.querySelector('.chat-menu-item:not(.chat-menu-item-danger)');
        return {danger:getComputedStyle(danger).color,normal:getComputedStyle(normal).color,
          radius:getComputedStyle(menu).borderRadius,visible:!!menu.getClientRects().length};
      })()`);
      assert.equal(result.visible,true);
      assert.notEqual(result.danger,result.normal,theme+' danger must differ');
      assert.equal(result.radius,'12px');
    }
    await page.evaluate(`document.querySelector('#dataMenuTrigger').click();openChatMenu(getCurrentChat().id,document.querySelector('.chat-row'))`);
    await page.waitFor(`!!document.querySelector('#chatMenuDropdown [data-action="rename"]')`);
    const chatMenu=await page.evaluate(`(() => {
      const menu=document.querySelector('#chatMenuDropdown');
      return {primary:getComputedStyle(menu.querySelector('[data-action="rename"]')).backgroundColor,
        secondary:getComputedStyle(menu.querySelector('[data-action="tags"]')).backgroundColor,
        danger:getComputedStyle(menu.querySelector('[data-action="delete"]')).color};
    })()`);
    assert.notEqual(chatMenu.primary,chatMenu.secondary);
    assert.notEqual(chatMenu.danger,await page.evaluate(`getComputedStyle(document.querySelector('#chatMenuDropdown [data-action="tags"]')).color`));
    await page.evaluate(`closeChatMenu();document.querySelector('#commandMenuBtn').click()`);
    await page.waitFor(`!!document.querySelector('.command-item.active')`);
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.command-item.active')).borderStyle`),'solid');
    return ['backup and reset','chat primary and delete','command selection'];
  });
}
