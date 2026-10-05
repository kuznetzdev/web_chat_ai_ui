import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { closeTransientUi, configureMockConnection, runBrowserAcceptanceSuite } from './browser_harness.mjs';

const VIEWPORTS = [
  { width: 390, height: 844, mobile: true, deviceScaleFactor: 2 },
  { width: 768, height: 1024, mobile: true, deviceScaleFactor: 2 },
  { width: 820, height: 1024, mobile: true, deviceScaleFactor: 2 },
  { width: 912, height: 900, mobile: false },
  { width: 1024, height: 768, mobile: false },
  { width: 1440, height: 900, mobile: false },
];

export async function runSuite() {
  await runBrowserAcceptanceSuite('topbar breakpoint regressions', async ({ page, origin }) => {
    await configureMockConnection(page, origin);
    await closeTransientUi(page);

    for (const viewport of VIEWPORTS) {
      await page.setViewport(viewport);
      await page.fill('#topModelSearchInput', '');
      await page.waitFor('!document.querySelector("#topModelSearchResults")?.hidden', 5_000);
      const picker = await page.evaluate(`(() => {
        const results = document.querySelector('#topModelSearchResults');
        const option = results?.querySelector('[data-model-pick]');
        const rect = option?.getBoundingClientRect();
        const hit = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
        return {
          width: window.innerWidth,
          overflow: getComputedStyle(document.querySelector('.top-actions')).overflow,
          pickerWidth: document.querySelector('#topModelPicker')?.getBoundingClientRect().width || 0,
          resultsWidth: results?.getBoundingClientRect().width || 0,
          visible: Boolean(rect && rect.width > 0 && rect.height > 0),
          hit: Boolean(hit && (hit === option || option.contains(hit))),
          fitsViewport: Boolean(rect && rect.left >= 0 && rect.right <= window.innerWidth + 1),
        };
      })()`);
      assert.equal(picker.visible, true, `model picker must remain visible at ${viewport.width}`);
      assert.equal(picker.hit, true, `model picker option must remain clickable at ${viewport.width}: ${JSON.stringify(picker)}`);
      assert.equal(picker.fitsViewport, true, `model picker option must fit viewport at ${viewport.width}`);
      assert.notEqual(picker.overflow, 'hidden', `top actions must not clip model picker at ${viewport.width}`);
      if (viewport.width >= 912) {
        assert.ok(picker.pickerWidth >= 280, `desktop model picker must be at least 280px at ${viewport.width}: ${JSON.stringify(picker)}`);
        assert.ok(picker.resultsWidth >= 360, `desktop model result panel must be at least 360px at ${viewport.width}: ${JSON.stringify(picker)}`);
      }
      if (viewport.width === 390) {
        assert.ok(picker.pickerWidth >= 270, `mobile model picker must keep a usable 270px target at 390: ${JSON.stringify(picker)}`);
      }

      if (viewport.width === 768 || viewport.width === 820) {
        await page.evaluate(`(() => {
          document.querySelector('#topModelSearchInput')?.blur();
          document.querySelector('#openSidebarBtn')?.click();
          return true;
        })()`);
        await page.waitFor('document.querySelector("#sidebar")?.classList.contains("open")', 5_000);
        await page.evaluate(`(() => {
          const button = Array.from(document.querySelectorAll('[data-chat-menu]')).find((node) => node.getClientRects().length > 0);
          if (!button) throw new Error('Visible chat menu trigger is missing');
          button.click();
          return true;
        })()`);
        await page.waitFor('!document.querySelector("#chatMenuDropdown")?.classList.contains("hidden")', 5_000);
        await page.click('#chatMenuDropdown [data-chat-menu-action="tags"]');
        await page.waitFor('!document.querySelector("#chatTagEditor")?.classList.contains("hidden")', 5_000);
        const tags = await page.evaluate(`(() => {
          const editor = document.querySelector('#chatTagEditor');
          const rect = editor?.getBoundingClientRect();
          const style = editor ? getComputedStyle(editor) : null;
          const topbar = document.querySelector('.topbar')?.getBoundingClientRect();
          return {
            width: rect?.width || 0,
            height: rect?.height || 0,
            display: style?.display || '',
            topbarHeight: topbar?.height || 0,
            noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          };
        })()`);
        assert.equal(tags.width > 0 && tags.height > 0, true, `tag editor must be reachable at ${viewport.width}: ${JSON.stringify(tags)}`);
        assert.equal(tags.display, 'grid', `tag editor must use its compact row at ${viewport.width}`);
        assert.equal(tags.noPageOverflow, true, `tag editor must not overflow at ${viewport.width}`);
        await closeTransientUi(page);
        await page.click('#closeSidebarBtn');
      }
    }
    page.assertNoBrowserErrors();
    const output=resolve(import.meta.dirname,'../output/playwright/stage6');
    await mkdir(output,{recursive:true});
    const matrix=[];
    await closeTransientUi(page);
    await page.evaluate(`document.querySelector('#topModelSearchInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));document.querySelector('#topModelSearchInput').blur()`);
    await page.evaluate(`(() => {
      const app=window.LocalChatAI.app,chat=app.state.chats.find(item=>item.id===app.state.currentChatId);
      chat.messages=[{id:'stage6-error',role:'error',title:'Запрос не выполнен',content:'Не удалось связаться с подключением',hint:'Проверьте адрес и доступность подключения.',status:'error',createdAt:new Date().toISOString()}];
      app.renderAll();window.setCompactStatus(chat.id,{phase:'error',message:'Сжатие не применено: недостаточно истории.'});
    })()`);
    for(const width of [320,390,1024,1440])for(const theme of ['dark','light'])for(const mode of ['normal','minimal']){
      await page.setViewport({width,height:900,mobile:width<600});
      await page.evaluate(`window.setTheme(${JSON.stringify(theme)});window.setThemeMode(${JSON.stringify(mode)});document.querySelector('#toastBox').replaceChildren()`);
      assert.deepEqual(await page.evaluate(`({theme:document.documentElement.dataset.theme,mode:document.documentElement.dataset.themeMode,themeAction:document.querySelector('#themeBtn').getAttribute('aria-label'),modeAction:document.querySelector('#themeModeBtn').textContent})`),{theme,mode,themeAction:theme==='dark'?'Включить светлую тему':'Включить тёмную тему',modeAction:mode==='minimal'?'Обычный вид':'Компактный вид'});
      await page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      const geometry=await page.evaluate(`(() => {
        const rect=id=>document.querySelector(id).getBoundingClientRect(),composer=rect('#composer'),box=rect('#composerBox'),rail=rect('#compactStatusRail');
        const targets=['#themeBtn','#commandMenuBtn','#quickConnectionBtn','#topModelSearchInput','#attachBtn','#sendBtn','.composer-thinking','.composer-tools-menu>summary'].map(selector=>{
          const node=document.querySelector(selector),r=node.getBoundingClientRect(),pseudo=getComputedStyle(node,'::before');
          const generated=pseudo.content!=='none'&&pseudo.content!=='normal';
          const w=Math.max(r.width,generated?(parseFloat(pseudo.width)||0):0),h=Math.max(r.height,generated?(parseFloat(pseudo.height)||0):0);
          const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          return {selector,width:w,height:h,left:r.left,top:r.top,actualWidth:r.width,actualHeight:r.height,hitId:hit?.id,hit:Boolean(hit&&(node===hit||node.contains(hit))),label:node.getAttribute('aria-label')||node.getAttribute('title')||node.getAttribute('placeholder')||node.closest('label')?.textContent||node.textContent};
        });
        const summary=document.querySelector('.composer-tools-menu>summary'),summaryRect=summary.getBoundingClientRect(),editor=document.querySelector('#chatTagEditor'),editorRect=document.querySelector('#chatTagInput').getBoundingClientRect(),picker=rect('#topModelPicker');
        const tagOverlap=editorRect.height>0&&editorRect.left<picker.right&&editorRect.right>picker.left&&editorRect.top<picker.bottom&&editorRect.bottom>picker.top;
        return {pageFits:document.documentElement.scrollWidth<=innerWidth+1,summaryFits:summary.scrollWidth<=summary.clientWidth+1&&summaryRect.right<=innerWidth+1,tagOverlap,tagClass:editor.className,tagRect:{left:editorRect.left,right:editorRect.right,top:editorRect.top,bottom:editorRect.bottom},composer:composer.height,box:box.height,railVisible:rail.height>0&&rail.top>=0&&rail.bottom<=innerHeight,errorVisible:rect('.msg-error').height>0,targets};
      })()`);
      const path=resolve(output,`${width}-${theme}-${mode}.png`),capture=await page.connection.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},page.sessionId);
      await writeFile(path,Buffer.from(capture.data,'base64'));
      assert.equal(geometry.pageFits,true,JSON.stringify({width,theme,mode,geometry}));
      assert.equal(geometry.summaryFits,true,JSON.stringify({width,theme,mode,geometry}));
      assert.equal(geometry.tagOverlap,false,JSON.stringify({width,theme,mode,geometry}));
      assert.equal(geometry.railVisible,true,JSON.stringify({width,theme,mode,geometry}));
      assert.equal(geometry.errorVisible,true);
      for(const target of geometry.targets){assert.equal(target.hit,true,JSON.stringify({width,theme,mode,target}));assert.ok(target.label.trim());if(width<600)assert.ok(target.width>=44&&target.height>=44,JSON.stringify({width,theme,mode,target}));}
      if(width<600){assert.ok(geometry.composer<=245,JSON.stringify(geometry));assert.ok(geometry.box<=84,JSON.stringify(geometry));}
      matrix.push({width,theme,mode,geometry,path});
    }
    console.log(JSON.stringify({matrix},null,2));
    console.log(JSON.stringify({ ok: true, suite: 'topbar breakpoint regressions', origin, viewports: VIEWPORTS.map(({ width }) => width) }, null, 2));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
